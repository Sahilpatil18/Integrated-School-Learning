"""Evidence module: append-only observations. Shared by the REST endpoint and
the sync push so both follow exactly the same rules."""
from __future__ import annotations

from datetime import timezone

from sqlalchemy.orm import Session

from . import config
from .common import ApplyResult
from .common import stored_utc as _stored_utc
from .common import to_utc_naive as _to_utc_naive
from .consent import has_active_consent
from .models import AuditLog, Concept, Observation, next_seq
from .policy import Actor, Resource, authorize
from .schemas import ObservationIn

__all__ = ["ApplyResult", "create_observation", "observation_to_dict"]


def observation_to_dict(o: Observation) -> dict:
    from datetime import timedelta

    local = (_stored_utc(o.observed_at).replace(tzinfo=timezone.utc)
             .astimezone(timezone(timedelta(minutes=o.observed_offset_min))))
    return {
        "id": o.id,
        "learner_id": o.learner_id,
        "class_section_id": o.class_section_id,
        "concept_id": o.concept_id,
        "domain": o.domain,
        "noticed": o.noticed,
        "context": o.context,
        "note": o.note,
        "observed_at": local.isoformat(),
        "author_id": o.author_id,
        "supersedes_id": o.supersedes_id,
        "client_seq": o.client_seq,
        "server_seq": o.server_seq,
    }


def _same_content(existing: Observation, data: ObservationIn, actor: Actor) -> bool:
    return (
        existing.learner_id == data.learner_id
        and existing.class_section_id == data.class_section_id
        and existing.concept_id == data.concept_id
        and existing.domain == data.domain
        and existing.noticed == data.noticed
        and existing.context == data.context
        and existing.note == data.note
        and existing.supersedes_id == data.supersedes_id
        and existing.client_seq == data.client_seq
        and existing.author_id == actor.id
        and _stored_utc(existing.observed_at) == _to_utc_naive(data.observed_at)
    )


def create_observation(session: Session, actor: Actor, purpose: str, data: ObservationIn) -> ApplyResult:
    # 1. Idempotency: a record we already hold is acknowledged, not duplicated.
    existing = session.get(Observation, data.id)
    if existing is not None:
        if existing.tenant_id == actor.tenant_id and _same_content(existing, data, actor):
            return ApplyResult(data.id, True, existing.server_seq)
        return ApplyResult(data.id, False, code="id_conflict",
                           detail="A different record already uses this id")

    # 2. Authorisation: teacher teaches this class and the learner is enrolled in it.
    decision = authorize(session, actor, "evidence:write",
                         Resource("learner_in_class", actor.tenant_id, data.class_section_id, data.learner_id),
                         purpose)
    if not decision:
        return ApplyResult(data.id, False, code=f"forbidden_{decision.reason}",
                           detail="Not permitted to record evidence for this learner in this class")

    # 3. Consent: a new note needs the family's active consent for this purpose.
    #    Corrections stay allowed: fixing an inaccurate record is the family's right.
    if data.supersedes_id is None:
        needed = config.CONSENT_FOR_PURPOSE.get(purpose)
        if needed is None or not has_active_consent(session, data.learner_id, needed):
            return ApplyResult(data.id, False, code="consent_required",
                               detail="No active family consent for classroom notes about this learner")

    # 4. Referential checks the client cannot be trusted with.
    if session.get(Concept, data.concept_id) is None:
        return ApplyResult(data.id, False, code="unknown_concept", detail=f"Concept {data.concept_id} not found")
    if data.supersedes_id is not None:
        prior = session.get(Observation, data.supersedes_id)
        if prior is None or prior.tenant_id != actor.tenant_id:
            return ApplyResult(data.id, False, code="unknown_supersedes",
                               detail="The observation being corrected was not found")
        if prior.learner_id != data.learner_id:
            return ApplyResult(data.id, False, code="supersedes_mismatch",
                               detail="A correction must be about the same learner")

    # 5. Append.
    seq = next_seq(session)
    session.add(Observation(
        id=data.id,
        tenant_id=actor.tenant_id,
        learner_id=data.learner_id,
        class_section_id=data.class_section_id,
        concept_id=data.concept_id,
        domain=data.domain,
        noticed=data.noticed,
        context=data.context,
        note=data.note,
        observed_at=_to_utc_naive(data.observed_at),
        observed_offset_min=int(data.observed_at.utcoffset().total_seconds() // 60),
        author_id=actor.id,
        device_id=actor.device_id,
        supersedes_id=data.supersedes_id,
        client_seq=data.client_seq,
        server_seq=seq,
    ))
    session.add(AuditLog(
        tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id,
        action="observation.create" if data.supersedes_id is None else "observation.supersede",
        entity="observation", entity_id=data.id, purpose=purpose,
        request_id=actor.request_id, policy_version=decision.policy_version,
    ))
    session.flush()
    return ApplyResult(data.id, True, seq)
