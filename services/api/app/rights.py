"""Families' data rights (build guide §9.4): a copy of their child's data,
a correction, or erasure.

* Requests are handled by the head teacher under the ``data_rights`` purpose,
  and every step is audited.
* A copy (access) is only produced for an open access request.
* Erasure is the single, narrow exception to the append-only rule: inside one
  transaction an ``erasure`` row is marked 'running', which is the only state in
  which the database accepts DELETEs on that learner's notes and family
  updates. The learner row is kept but stripped of personal details, so the
  consent ledger (the school's proof of what the family agreed to) and the
  audit log stay intact. Devices receive the erasure on their next sync and
  delete their local copies.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from . import config
from .common import new_ulid, utc_iso
from .consent import consent_to_dict
from .errors import Problem
from .evidence import observation_to_dict
from .family import family_share_to_dict
from .models import (
    AppUser, AuditLog, ClassSection, Concept, Consent, DataRequest, Enrolment, Erasure, FamilyShare, Learner,
    NextStepLearner, Observation, School, next_seq,
)
from .respond import current_status, steps_for_learner
from .policy import Actor, Decision, Resource, authorize

PURPOSE = "data_rights"
KINDS = ("access", "correction", "erasure")


def _guard(s: Session, actor: Actor, school_id: str, purpose: str) -> Decision:
    d = authorize(s, actor, "dsr:handle", Resource("school", actor.tenant_id, school_id=school_id), purpose)
    if not d:
        raise Problem(403, f"forbidden_{d.reason}", "Not permitted to handle data requests for this school")
    if purpose != PURPOSE:
        raise Problem(403, "forbidden_purpose", f"Data requests are handled under '{PURPOSE}'")
    return d


def _audit(s: Session, actor: Actor, action: str, entity_id: str, d: Decision) -> None:
    s.add(AuditLog(tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id, action=action,
                   entity="data_request", entity_id=entity_id, purpose=PURPOSE, request_id=actor.request_id,
                   policy_version=d.policy_version))


def _current_class(s: Session, learner_id: str) -> ClassSection | None:
    return s.execute(select(ClassSection).join(Enrolment, Enrolment.class_section_id == ClassSection.id)
                     .where(Enrolment.learner_id == learner_id, Enrolment.end_date.is_(None))).scalars().first()


def request_to_dict(s: Session, r: DataRequest) -> dict:
    learner = s.get(Learner, r.learner_id)
    cls = _current_class(s, r.learner_id)
    erased = s.execute(select(Erasure).where(Erasure.learner_id == r.learner_id, Erasure.state == "done")).scalars().first()
    names = {u.id: u.name for u in s.execute(select(AppUser).where(AppUser.id.in_([r.created_by, r.closed_by or ""]))).scalars()}
    return {
        "id": r.id, "kind": r.kind, "status": r.status, "learner_id": r.learner_id,
        "learner_name": learner.display_name if learner else "", "local_id": learner.local_id if learner else "",
        "class_label": f"{cls.grade}{cls.section}" if cls else None, "erased": erased is not None,
        "requested_by": r.requested_by, "relationship": r.relationship, "received_on": r.received_on,
        "due_on": r.due_on, "details": r.details, "outcome_note": r.outcome_note,
        "created_by": names.get(r.created_by), "closed_by": names.get(r.closed_by) if r.closed_by else None,
        "closed_at": utc_iso(r.closed_at),
        "removed": erased.removed if erased else None,
    }


def list_requests(s: Session, actor: Actor, school_id: str, purpose: str) -> dict:
    _guard(s, actor, school_id, purpose)
    rows = s.execute(select(DataRequest).where(DataRequest.school_id == school_id)
                     .order_by(DataRequest.status != "open", DataRequest.due_on, DataRequest.created_at.desc())).scalars().all()
    return {"items": [request_to_dict(s, r) for r in rows], "due_days": config.DATA_REQUEST_DUE_DAYS}


def school_learners(s: Session, actor: Actor, school_id: str, purpose: str) -> dict:
    _guard(s, actor, school_id, purpose)
    rows = s.execute(select(Learner, ClassSection).join(Enrolment, Enrolment.learner_id == Learner.id)
                     .join(ClassSection, ClassSection.id == Enrolment.class_section_id)
                     .where(Learner.school_id == school_id, Enrolment.end_date.is_(None))
                     .order_by(ClassSection.grade, ClassSection.section, Learner.local_id)).all()
    return {"items": [{"id": l.id, "display_name": l.display_name, "local_id": l.local_id,
                       "class_label": f"{c.grade}{c.section}"} for l, c in rows]}


def create_request(s: Session, actor: Actor, school_id: str, purpose: str, body) -> dict:
    d = _guard(s, actor, school_id, purpose)
    existing = s.get(DataRequest, body.id)
    if existing is not None:
        if existing.tenant_id == actor.tenant_id and existing.learner_id == body.learner_id and existing.kind == body.kind:
            return request_to_dict(s, existing)
        raise Problem(409, "id_conflict", "A different request already uses this id")
    learner = s.get(Learner, body.learner_id)
    if learner is None or learner.tenant_id != actor.tenant_id or learner.school_id != school_id:
        raise Problem(404, "unknown_learner", "No such learner in this school")
    if s.execute(select(Erasure.id).where(Erasure.learner_id == learner.id, Erasure.state == "done")).first():
        raise Problem(409, "already_erased", "This learner's records were already erased")
    received = date.fromisoformat(body.received_on)
    if received > date.today():
        raise Problem(422, "received_in_future", "The date received cannot be in the future")
    r = DataRequest(id=body.id, tenant_id=actor.tenant_id, school_id=school_id, learner_id=learner.id, kind=body.kind,
                    requested_by=body.requested_by, relationship=body.relationship, received_on=body.received_on,
                    due_on=(received + timedelta(days=config.DATA_REQUEST_DUE_DAYS)).isoformat(),
                    details=body.details, status="open", created_by=actor.id)
    s.add(r)
    _audit(s, actor, "dsr.create", r.id, d)
    s.flush()
    return request_to_dict(s, r)


def _open_request(s: Session, actor: Actor, request_id: str, purpose: str, kind: str | None = None) -> tuple[DataRequest, Decision]:
    r = s.get(DataRequest, request_id)
    if r is None or r.tenant_id != actor.tenant_id:
        raise Problem(404, "not_found", "No such request")
    d = _guard(s, actor, r.school_id, purpose)
    if r.status != "open":
        raise Problem(409, "request_closed", "This request is already closed")
    if kind and r.kind != kind:
        raise Problem(409, "wrong_kind", f"This is not a request for {kind}")
    return r, d


def export(s: Session, actor: Actor, request_id: str, purpose: str) -> dict:
    """Everything the school holds about the learner, for the family."""
    r, d = _open_request(s, actor, request_id, purpose, kind="access")
    learner = s.get(Learner, r.learner_id)
    school = s.get(School, r.school_id)
    enrolments = s.execute(select(Enrolment, ClassSection).join(ClassSection, ClassSection.id == Enrolment.class_section_id)
                           .where(Enrolment.learner_id == learner.id).order_by(Enrolment.start_date)).all()
    obs = s.execute(select(Observation).where(Observation.learner_id == learner.id)
                    .order_by(Observation.observed_at)).scalars().all()
    concepts = {c.code: c.title for c in s.execute(select(Concept)).scalars()}
    users = {u.id: u.name for u in s.execute(select(AppUser).where(AppUser.tenant_id == actor.tenant_id)).scalars()}
    consents = s.execute(select(Consent).where(Consent.subject_id == learner.id).order_by(Consent.server_seq)).scalars().all()
    shares = s.execute(select(FamilyShare).where(FamilyShare.learner_id == learner.id)
                       .order_by(FamilyShare.shared_at)).scalars().all()
    steps = steps_for_learner(s, learner.id)
    ids = [learner.id] + [o.id for o in obs] + [c.id for c in consents] + [f.id for f in shares] + [n.id for n in steps]
    access = s.execute(select(AuditLog).where(AuditLog.entity_id.in_(ids)).order_by(AuditLog.at)).scalars().all()
    _audit(s, actor, "dsr.export", r.id, d)
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "request": request_to_dict(s, r),
        "school": {"name": school.name, "district": school.district},
        "learner": {"display_name": learner.display_name, "local_id": learner.local_id, "dob_month": learner.dob_month,
                    "languages": learner.languages, "access_notes": learner.access_notes},
        "enrolments": [{"class": f"{c.grade}{c.section}", "academic_year": c.academic_year,
                        "start_date": e.start_date, "end_date": e.end_date} for e, c in enrolments],
        "notes": [{**observation_to_dict(o), "author_name": users.get(o.author_id, ""),
                   "concept_title": concepts.get(o.concept_id, {})} for o in obs],
        "consent": [{**consent_to_dict(c), "recorded_by_name": users.get(c.recorded_by, "")} for c in consents],
        "family_updates": [{**family_share_to_dict(f), "shared_by_name": users.get(f.shared_by, "")} for f in shares],
        # Teaching plans the child was part of. The text is about teaching, never a label.
        "next_steps": [{"decided_at": utc_iso(n.decided_at), "kind": n.kind, "concept_title": concepts.get(n.concept_id, {}),
                        "decision": n.decision, "status": current_status(s, n), "text": n.final_text or n.suggested_text,
                        "decided_by_name": users.get(n.decided_by, "")} for n in steps],
        "access_log": [{"at": utc_iso(a.at), "who": users.get(a.actor_id, a.actor_id), "action": a.action,
                        "purpose": a.purpose} for a in access],
        "not_held": ["Aadhaar or other national ID", "marks, scores, ranks or ability levels",
                     "photos, audio or biometrics", "phone numbers or addresses"],
    }


def erase(s: Session, actor: Actor, request_id: str, purpose: str, confirm_name: str) -> dict:
    r, d = _open_request(s, actor, request_id, purpose, kind="erasure")
    learner = s.get(Learner, r.learner_id)
    if " ".join(confirm_name.split()).casefold() != " ".join(learner.display_name.split()).casefold():
        raise Problem(422, "confirm_mismatch", "Type the learner's full name exactly to confirm")

    run = Erasure(id=new_ulid(), tenant_id=actor.tenant_id, learner_id=learner.id, request_id=r.id,
                  state="running", removed={}, executed_by=actor.id, server_seq=0)
    s.add(run)
    s.flush()
    n_obs = s.execute(select(func.count()).select_from(Observation).where(Observation.learner_id == learner.id)).scalar_one()
    n_share = s.execute(select(func.count()).select_from(FamilyShare).where(FamilyShare.learner_id == learner.id)).scalar_one()
    n_steps = s.execute(select(func.count()).select_from(NextStepLearner).where(NextStepLearner.learner_id == learner.id)).scalar_one()
    s.execute(delete(Observation).where(Observation.learner_id == learner.id))
    s.execute(delete(FamilyShare).where(FamilyShare.learner_id == learner.id))
    # The child leaves each next-step group; the rest of the group's record stays.
    s.execute(delete(NextStepLearner).where(NextStepLearner.learner_id == learner.id))

    today = date.today().isoformat()
    learner.display_name = "Erased record"
    learner.local_id = f"ERASED-{learner.id[-6:]}"
    learner.dob_month = None
    learner.languages = []
    learner.access_notes = None
    learner.server_seq = next_seq(s)
    for e in s.execute(select(Enrolment).where(Enrolment.learner_id == learner.id, Enrolment.end_date.is_(None))).scalars():
        e.end_date = today
        e.server_seq = next_seq(s)

    run.removed = {"notes": n_obs, "family_updates": n_share, "next_steps": n_steps}
    run.state = "done"
    run.server_seq = next_seq(s)          # last, so devices apply it after the learner change
    r.status = "completed"
    r.outcome_note = f"Erased {n_obs} note(s) and {n_share} family update(s). Consent record and access log kept."
    r.closed_by = actor.id
    r.closed_at = datetime.now(timezone.utc)
    _audit(s, actor, "dsr.erase", r.id, d)
    s.flush()
    return request_to_dict(s, r)


def close(s: Session, actor: Actor, request_id: str, purpose: str, outcome: str, note: str | None) -> dict:
    r, d = _open_request(s, actor, request_id, purpose)
    if outcome == "completed" and r.kind == "erasure":
        raise Problem(409, "use_erase", "An erasure is completed by erasing, not by closing")
    if outcome == "declined" and not (note and note.strip()):
        raise Problem(422, "reason_required", "Give the reason for declining; the family must be told why")
    r.status = outcome
    r.outcome_note = note.strip() if note else None
    r.closed_by = actor.id
    r.closed_at = datetime.now(timezone.utc)
    _audit(s, actor, f"dsr.{'close' if outcome == 'completed' else 'decline'}", r.id, d)
    s.flush()
    return request_to_dict(s, r)


def erasure_to_dict(e: Erasure) -> dict:
    return {"id": e.id, "learner_id": e.learner_id, "executed_at": utc_iso(e.executed_at)}

