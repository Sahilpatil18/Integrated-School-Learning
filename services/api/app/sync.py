"""Sync engine, server side (build guide §10).

One endpoint, two phases: push the device's outbox, then pull everything the
device is allowed to see with server_seq > cursor. Push before pull so the
teacher's own writes are durable before anyone else's changes arrive.
"""
from __future__ import annotations

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .consent import consent_to_dict, notice_to_dict, record_consent
from .evidence import create_observation, observation_to_dict
from .family import family_share_to_dict, record_family_share
from .models import (
    ClassSection, Concept, Consent, ConsentNotice, Enrolment, Erasure, FamilyShare, Learner, NextStep, NextStepEvent,
    Observation,
)
from .policy import Actor, Resource, authorize, taught_class_ids
from .respond import next_step_event_to_dict, next_step_to_dict, record_next_step, record_next_step_event
from .rights import erasure_to_dict
from .schemas import (
    Applied, Change, ConsentIn, FamilyShareIn, NextStepEventIn, NextStepIn, ObservationIn, Rejected, SyncRequest,
    SyncResponse,
)

# Order matters within one batch: the client sends consent before the notes
# that depend on it, and the server applies items in the order received.
PUSHABLE = {
    "observation": (ObservationIn, create_observation),
    "consent": (ConsentIn, record_consent),
    "family_share": (FamilyShareIn, record_family_share),
    # A decision cites notes, so it follows them; a status change follows its step.
    "next_step": (NextStepIn, record_next_step),
    "next_step_event": (NextStepEventIn, record_next_step_event),
}
PULLABLE = {"class_section", "learner", "enrolment", "concept", "observation", "consent", "consent_notice",
            "family_share", "next_step", "next_step_event", "erasure"}


def _class_dict(c: ClassSection) -> dict:
    return {"id": c.id, "school_id": c.school_id, "grade": c.grade, "section": c.section,
            "academic_year": c.academic_year}


def _learner_dict(l: Learner) -> dict:
    return {"id": l.id, "local_id": l.local_id, "display_name": l.display_name,
            "languages": l.languages, "access_notes": l.access_notes}


def _enrolment_dict(e: Enrolment) -> dict:
    return {"id": e.id, "learner_id": e.learner_id, "class_section_id": e.class_section_id,
            "start_date": e.start_date, "end_date": e.end_date}


def _concept_dict(c: Concept) -> dict:
    return {"code": c.code, "grade": c.grade, "subject": c.subject, "title": c.title,
            "prerequisites": c.prerequisites, "misconceptions": c.misconceptions, "release": c.release}


def push(session: Session, actor: Actor, purpose: str, req: SyncRequest) -> tuple[list[Applied], list[Rejected]]:
    applied: list[Applied] = []
    rejected: list[Rejected] = []
    for item in req.push[: config.SYNC_PUSH_MAX_ITEMS]:
        if item.entity not in PUSHABLE:
            rejected.append(Rejected(id=item.id, entity=item.entity, code="unsupported_entity",
                                     detail=f"'{item.entity}' cannot be pushed in this release"))
            continue
        item_purpose = item.purpose or purpose
        if item_purpose not in config.PURPOSES or item_purpose not in actor.allowed_purposes:
            rejected.append(Rejected(id=item.id, entity=item.entity, code="purpose_not_permitted",
                                     detail=f"Cannot act under '{item_purpose}'"))
            continue
        model, apply = PUSHABLE[item.entity]
        try:
            data = model.model_validate({**item.payload, "id": item.id})
        except ValidationError as e:
            rejected.append(Rejected(id=item.id, entity=item.entity, code="invalid_payload",
                                     detail="; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors())))
            continue
        result = apply(session, actor, item_purpose, data)
        if result.ok:
            applied.append(Applied(id=result.id, server_seq=result.server_seq))
        else:
            rejected.append(Rejected(id=result.id, entity=item.entity, code=result.code, detail=result.detail))
    overflow = req.push[config.SYNC_PUSH_MAX_ITEMS:]
    for item in overflow:
        rejected.append(Rejected(id=item.id, entity=item.entity, code="batch_too_large",
                                 detail="Retry in the next batch"))
    return applied, rejected


def scope_classes(session: Session, actor: Actor, purpose: str) -> set[str]:
    class_ids = taught_class_ids(session, actor) if actor.role == "teacher" else set()
    # Defence in depth: every class must still pass the policy function.
    return {c for c in class_ids
            if authorize(session, actor, "roster:read", Resource("class_section", actor.tenant_id, c), purpose)}


def pull(session: Session, actor: Actor, purpose: str, cursor: int, entities: set[str], limit: int,
         class_ids: set[str]) -> tuple[list[Change], int, bool]:
    if not class_ids:
        return [], cursor, False

    fetch = limit + 1
    buckets: list[list[Change]] = []
    truncated = False

    def bucket(rows, entity, to_dict, key="id"):
        nonlocal truncated
        rows = list(rows)
        if len(rows) > limit:
            truncated = True
        buckets.append([Change(entity=entity, id=key(r) if callable(key) else getattr(r, key),
                               server_seq=r.server_seq, data=to_dict(r))
                        for r in rows[:fetch]])

    if "class_section" in entities:
        bucket(session.execute(select(ClassSection).where(
            ClassSection.id.in_(class_ids), ClassSection.server_seq > cursor)
            .order_by(ClassSection.server_seq).limit(fetch)).scalars(), "class_section", _class_dict)

    grades = set(session.execute(select(ClassSection.grade).where(ClassSection.id.in_(class_ids))).scalars())
    if "concept" in entities:
        bucket(session.execute(select(Concept).where(
            Concept.grade.in_(grades), Concept.server_seq > cursor)
            .order_by(Concept.server_seq).limit(fetch)).scalars(), "concept", _concept_dict, key="code")

    if "enrolment" in entities:
        bucket(session.execute(select(Enrolment).where(
            Enrolment.class_section_id.in_(class_ids), Enrolment.server_seq > cursor)
            .order_by(Enrolment.server_seq).limit(fetch)).scalars(), "enrolment", _enrolment_dict)

    enrolled = select(Enrolment.learner_id).where(Enrolment.class_section_id.in_(class_ids))
    if "learner" in entities:
        bucket(session.execute(select(Learner).where(
            Learner.id.in_(enrolled), Learner.server_seq > cursor)
            .order_by(Learner.server_seq).limit(fetch)).scalars(), "learner", _learner_dict)

    if "observation" in entities:
        bucket(session.execute(select(Observation).where(
            Observation.class_section_id.in_(class_ids), Observation.server_seq > cursor)
            .order_by(Observation.server_seq).limit(fetch)).scalars(), "observation", observation_to_dict)

    if "consent" in entities:
        bucket(session.execute(select(Consent).where(
            Consent.subject_id.in_(enrolled), Consent.server_seq > cursor)
            .order_by(Consent.server_seq).limit(fetch)).scalars(), "consent", consent_to_dict)

    if "consent_notice" in entities:
        bucket(session.execute(select(ConsentNotice).where(
            ConsentNotice.tenant_id == actor.tenant_id, ConsentNotice.server_seq > cursor)
            .order_by(ConsentNotice.server_seq).limit(fetch)).scalars(), "consent_notice",
            notice_to_dict, key=lambda n: f"{n.version}:{n.language}")

    if "family_share" in entities:
        bucket(session.execute(select(FamilyShare).where(
            FamilyShare.class_section_id.in_(class_ids), FamilyShare.server_seq > cursor)
            .order_by(FamilyShare.server_seq).limit(fetch)).scalars(), "family_share", family_share_to_dict)

    if "next_step" in entities:
        bucket(session.execute(select(NextStep).where(
            NextStep.class_section_id.in_(class_ids), NextStep.server_seq > cursor)
            .order_by(NextStep.server_seq).limit(fetch)).scalars(), "next_step",
            lambda n: next_step_to_dict(session, n))

    if "next_step_event" in entities:
        bucket(session.execute(select(NextStepEvent).where(
            NextStepEvent.class_section_id.in_(class_ids), NextStepEvent.server_seq > cursor)
            .order_by(NextStepEvent.server_seq).limit(fetch)).scalars(), "next_step_event", next_step_event_to_dict)

    if "erasure" in entities:
        # Tells devices to delete their local copies of an erased learner's records.
        bucket(session.execute(select(Erasure).where(
            Erasure.learner_id.in_(enrolled), Erasure.state == "done", Erasure.server_seq > cursor)
            .order_by(Erasure.server_seq).limit(fetch)).scalars(), "erasure", erasure_to_dict)

    merged = sorted((c for b in buckets for c in b), key=lambda c: c.server_seq)
    page = merged[:limit]
    has_more = truncated or len(merged) > limit
    new_cursor = page[-1].server_seq if page else cursor

    # A learner newly enrolled into this class may have an older server_seq than
    # the device cursor. Ship the learner alongside its enrolment so the roster
    # is never missing a child. (Same seq as the enrolment; cursor unaffected.)
    if "learner" in entities:
        have = {c.id for c in page if c.entity == "learner"}
        needed = {c.data["learner_id"] for c in page if c.entity == "enrolment"} - have
        if needed:
            for l in session.execute(select(Learner).where(Learner.id.in_(needed))).scalars():
                page.append(Change(entity="learner", id=l.id, server_seq=l.server_seq, data=_learner_dict(l)))
    return page, new_cursor, has_more


def run_sync(session: Session, actor: Actor, purpose: str, req: SyncRequest) -> SyncResponse:
    actor.device_id = req.device_id
    applied, rejected = push(session, actor, purpose, req)
    session.flush()
    limit = min(req.pull.limit or config.SYNC_PULL_DEFAULT_LIMIT, config.SYNC_PULL_MAX_LIMIT)
    entities = set(req.pull.entities) & PULLABLE
    classes = scope_classes(session, actor, purpose)
    changes, cursor, has_more = pull(session, actor, purpose, req.cursor, entities, limit, classes)
    return SyncResponse(cursor=cursor, applied=applied, rejected=rejected, conflicts=[],
                        changes=changes, has_more=has_more, scope=sorted(classes))
