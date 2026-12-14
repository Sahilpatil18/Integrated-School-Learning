"""Respond (build guide Slice 2): next steps with evidence and reasons.

Suggestions are computed by versioned rules on the teacher's device, so they
work with no network (P1, P6: the rules *are* the fallback). The server's job
is to keep an honest, append-only record of what was suggested, why, and what
the teacher decided, and to refuse anything that does not hold up:

* only a teacher of the class may decide (``plan:write``), under
  ``classroom_instruction``;
* every child in the group is enrolled in the class and has active
  instruction consent;
* every piece of evidence is a real note about that child, in that class, on
  that concept: no suggestion without evidence (explainability);
* a rejection carries a reason code; an edit carries the teacher's text;
* status changes follow the graph planned -> done | dropped, and anything
  else is refused with an explanation, never coerced.
"""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .common import ApplyResult, stored_utc, to_utc_naive, utc_iso
from .consent import has_active_consent
from .models import AuditLog, Concept, NextStep, NextStepEvent, NextStepLearner, Observation, next_seq
from .policy import Actor, Resource, authorize
from .schemas import NextStepEventIn, NextStepIn

PURPOSE = "classroom_instruction"
REJECT_REASONS = {"not_relevant", "already_doing", "not_now", "notes_out_of_date", "other"}
EDIT_REASONS = {"changed_group", "changed_activity", "changed_wording", "other"}
# The allowed status graph. A rejected suggestion has no status to change.
TRANSITIONS = {"planned": {"done", "dropped"}, "done": set(), "dropped": set(), "rejected": set()}


def _local_iso(at, offset_min: int) -> str:
    from datetime import timezone
    return (stored_utc(at).replace(tzinfo=timezone.utc)
            .astimezone(timezone(timedelta(minutes=offset_min))).isoformat())


def next_step_to_dict(session: Session, n: NextStep) -> dict:
    members = session.execute(select(NextStepLearner).where(NextStepLearner.next_step_id == n.id)
                              .order_by(NextStepLearner.learner_id)).scalars().all()
    return {
        "id": n.id, "class_section_id": n.class_section_id, "concept_id": n.concept_id, "kind": n.kind,
        "audience": n.audience, "rule_id": n.rule_id, "rule_version": n.rule_version, "origin": n.origin,
        "confidence": n.confidence, "language": n.language, "suggested_text": n.suggested_text,
        "decision": n.decision, "final_text": n.final_text, "reason_code": n.reason_code,
        "learners": [{"learner_id": m.learner_id, "evidence_ids": m.evidence_ids} for m in members],
        "decided_by": n.decided_by, "decided_at": _local_iso(n.decided_at, n.decided_offset_min),
        "server_seq": n.server_seq,
    }


def next_step_event_to_dict(e: NextStepEvent) -> dict:
    return {"id": e.id, "next_step_id": e.next_step_id, "class_section_id": e.class_section_id,
            "to_status": e.to_status, "note": e.note, "actor_id": e.actor_id,
            "at": _local_iso(e.at, e.at_offset_min), "server_seq": e.server_seq}


def current_status(session: Session, step: NextStep) -> str:
    if step.decision == "rejected":
        return "rejected"
    last = session.execute(select(NextStepEvent).where(NextStepEvent.next_step_id == step.id)
                           .order_by(NextStepEvent.server_seq.desc())).scalars().first()
    return last.to_status if last else "planned"


def _same(e: NextStep, d: NextStepIn, actor: Actor) -> bool:
    return (e.class_section_id == d.class_section_id and e.concept_id == d.concept_id and e.decision == d.decision
            and e.rule_id == d.rule_id and e.decided_by == actor.id
            and stored_utc(e.decided_at) == to_utc_naive(d.decided_at))


def record_next_step(session: Session, actor: Actor, purpose: str, d: NextStepIn) -> ApplyResult:
    existing = session.get(NextStep, d.id)
    if existing is not None:
        if existing.tenant_id == actor.tenant_id and _same(existing, d, actor):
            return ApplyResult(d.id, True, existing.server_seq)
        return ApplyResult(d.id, False, code="id_conflict", detail="A different record already uses this id")

    decision = authorize(session, actor, "plan:write",
                         Resource("class_section", actor.tenant_id, d.class_section_id), purpose)
    if not decision:
        return ApplyResult(d.id, False, code=f"forbidden_{decision.reason}",
                           detail="Not permitted to plan next steps for this class")
    if purpose != PURPOSE:
        return ApplyResult(d.id, False, code="forbidden_purpose",
                           detail=f"Next steps are planned under the '{PURPOSE}' purpose")
    if session.get(Concept, d.concept_id) is None:
        return ApplyResult(d.id, False, code="unknown_concept", detail=f"Concept {d.concept_id} not found")

    # Decision shape.
    if d.decision == "rejected":
        if d.reason_code not in REJECT_REASONS:
            return ApplyResult(d.id, False, code="reason_required",
                               detail="Say why the suggestion does not fit; reasons improve the rules")
        if d.final_text:
            return ApplyResult(d.id, False, code="invalid_payload", detail="A rejected step has no final text")
    elif d.decision == "edited":
        if not (d.final_text and d.final_text.strip()):
            return ApplyResult(d.id, False, code="text_required", detail="An edited step needs the teacher's text")
        if d.reason_code is not None and d.reason_code not in EDIT_REASONS:
            return ApplyResult(d.id, False, code="invalid_payload", detail="Unknown reason for the edit")
    elif d.final_text not in (None, d.suggested_text) or d.reason_code is not None:
        return ApplyResult(d.id, False, code="invalid_payload",
                           detail="An accepted step keeps the suggested text; use 'edited' to change it")

    # The group: enrolled, consented, no duplicates.
    ids = [m.learner_id for m in d.learners]
    if len(set(ids)) != len(ids):
        return ApplyResult(d.id, False, code="invalid_payload", detail="A child is listed twice")
    for lid in ids:
        if not authorize(session, actor, "plan:write",
                         Resource("learner_in_class", actor.tenant_id, d.class_section_id, lid), purpose):
            return ApplyResult(d.id, False, code="learner_not_in_class",
                               detail="Every child in the group must be enrolled in this class")
        if not has_active_consent(session, lid, "instruction"):
            return ApplyResult(d.id, False, code="consent_required",
                               detail="No active family consent for classroom notes about a child in the group")

    # Evidence: real notes, about that child, in this class, on this concept.
    wanted = {e for m in d.learners for e in m.evidence_ids}
    if not wanted:
        return ApplyResult(d.id, False, code="evidence_required",
                           detail="A next step must show the notes it is based on")
    found = {o.id: o for o in session.execute(select(Observation).where(Observation.id.in_(wanted))).scalars()}
    for m in d.learners:
        for eid in m.evidence_ids:
            o = found.get(eid)
            if (o is None or o.tenant_id != actor.tenant_id or o.class_section_id != d.class_section_id
                    or o.concept_id != d.concept_id or o.learner_id != m.learner_id):
                return ApplyResult(d.id, False, code="evidence_mismatch",
                                   detail="A cited note is not about this child, class and topic")

    seq = next_seq(session)
    final = d.suggested_text if d.decision == "accepted" else (d.final_text.strip() if d.final_text else None)
    session.add(NextStep(
        id=d.id, tenant_id=actor.tenant_id, class_section_id=d.class_section_id, concept_id=d.concept_id,
        kind=d.kind, audience=d.audience, rule_id=d.rule_id, rule_version=d.rule_version, origin=d.origin,
        confidence=d.confidence, language=d.language, suggested_text=d.suggested_text, decision=d.decision,
        final_text=final, reason_code=d.reason_code, decided_by=actor.id, device_id=actor.device_id,
        decided_at=to_utc_naive(d.decided_at),
        decided_offset_min=int(d.decided_at.utcoffset().total_seconds() // 60), server_seq=seq,
    ))
    session.flush()
    for m in d.learners:
        session.add(NextStepLearner(next_step_id=d.id, learner_id=m.learner_id, tenant_id=actor.tenant_id,
                                    evidence_ids=list(dict.fromkeys(m.evidence_ids))))
    session.add(AuditLog(
        tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id,
        action=f"nextstep.{ {'accepted': 'accept', 'edited': 'edit', 'rejected': 'reject'}[d.decision] }",
        entity="next_step", entity_id=d.id, purpose=purpose,
        request_id=actor.request_id, policy_version=decision.policy_version,
    ))
    session.flush()
    return ApplyResult(d.id, True, seq)


def record_next_step_event(session: Session, actor: Actor, purpose: str, d: NextStepEventIn) -> ApplyResult:
    existing = session.get(NextStepEvent, d.id)
    if existing is not None:
        if (existing.tenant_id == actor.tenant_id and existing.next_step_id == d.next_step_id
                and existing.to_status == d.to_status and existing.actor_id == actor.id):
            return ApplyResult(d.id, True, existing.server_seq)
        return ApplyResult(d.id, False, code="id_conflict", detail="A different record already uses this id")

    step = session.get(NextStep, d.next_step_id)
    if step is None or step.tenant_id != actor.tenant_id:
        return ApplyResult(d.id, False, code="unknown_step", detail="The next step was not found")
    decision = authorize(session, actor, "plan:write",
                         Resource("class_section", actor.tenant_id, step.class_section_id), purpose)
    if not decision:
        return ApplyResult(d.id, False, code=f"forbidden_{decision.reason}",
                           detail="Not permitted to update next steps for this class")
    if purpose != PURPOSE:
        return ApplyResult(d.id, False, code="forbidden_purpose",
                           detail=f"Next steps are updated under the '{PURPOSE}' purpose")

    now = current_status(session, step)
    if now == d.to_status:
        # Two devices marked the same thing offline: both are right; keep one record.
        last = session.execute(select(NextStepEvent).where(NextStepEvent.next_step_id == step.id)
                               .order_by(NextStepEvent.server_seq.desc())).scalars().first()
        return ApplyResult(d.id, True, last.server_seq)
    if d.to_status not in TRANSITIONS[now]:
        return ApplyResult(d.id, False, code="illegal_transition",
                           detail=f"A step that is '{now}' cannot become '{d.to_status}'")

    seq = next_seq(session)
    session.add(NextStepEvent(
        id=d.id, tenant_id=actor.tenant_id, next_step_id=step.id, class_section_id=step.class_section_id,
        to_status=d.to_status, note=d.note.strip() if d.note else None, actor_id=actor.id,
        device_id=actor.device_id, at=to_utc_naive(d.at),
        at_offset_min=int(d.at.utcoffset().total_seconds() // 60), server_seq=seq,
    ))
    session.add(AuditLog(
        tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id,
        action=f"nextstep.{d.to_status}", entity="next_step", entity_id=step.id, purpose=purpose,
        request_id=actor.request_id, policy_version=decision.policy_version,
    ))
    session.flush()
    return ApplyResult(d.id, True, seq)


def steps_for_learner(session: Session, learner_id: str) -> list[NextStep]:
    """Every next step a child was part of (for a family's copy of their data)."""
    return list(session.execute(
        select(NextStep).join(NextStepLearner, NextStepLearner.next_step_id == NextStep.id)
        .where(NextStepLearner.learner_id == learner_id).order_by(NextStep.decided_at)).scalars())


def class_step_counts(session: Session, class_id: str, since) -> dict:
    """Counts only, for the head teacher: planned and done in the window."""
    steps = session.execute(select(NextStep).where(NextStep.class_section_id == class_id)).scalars().all()
    planned = [n for n in steps if n.decision != "rejected" and stored_utc(n.decided_at) >= since]
    done = session.execute(select(NextStepEvent).where(
        NextStepEvent.class_section_id == class_id, NextStepEvent.to_status == "done")).scalars().all()
    return {"steps_planned_30d": len(planned),
            "steps_done_30d": sum(1 for e in done if stored_utc(e.at) >= since),
            "steps_reviewed_30d": sum(1 for n in steps if stored_utc(n.decided_at) >= since)}


__all__ = ["record_next_step", "record_next_step_event", "next_step_to_dict", "next_step_event_to_dict",
           "steps_for_learner", "class_step_counts", "current_status", "utc_iso"]
