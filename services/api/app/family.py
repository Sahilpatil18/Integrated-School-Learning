"""Family updates (project plan: families as partners).

A teacher composes a short, strengths-first update on the device, reviews it,
and shares it (WhatsApp, SMS, print). The server keeps an append-only record of
what left the school. Rules, all fail closed:

* only under the ``family_communication`` purpose;
* only for a learner in the teacher's own class;
* only while the family's ``family_communication`` consent is active.
"""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy.orm import Session

from .common import ApplyResult, stored_utc, to_utc_naive, utc_iso
from .consent import has_active_consent
from .models import AuditLog, FamilyShare, next_seq
from .policy import Actor, Resource, authorize
from .schemas import FamilyShareIn

FAMILY_PURPOSE = "family_communication"


def family_share_to_dict(f: FamilyShare) -> dict:
    local = stored_utc(f.shared_at) + timedelta(minutes=f.shared_offset_min)
    return {
        "id": f.id, "learner_id": f.learner_id, "class_section_id": f.class_section_id,
        "period_days": f.period_days, "note_count": f.note_count, "language": f.language,
        "channel": f.channel, "message": f.message, "shared_by": f.shared_by,
        "shared_at": utc_iso(f.shared_at), "shared_local_day": local.date().isoformat(),
        "server_seq": f.server_seq,
    }


def _same(e: FamilyShare, d: FamilyShareIn, actor: Actor) -> bool:
    return (e.learner_id == d.learner_id and e.class_section_id == d.class_section_id
            and e.channel == d.channel and e.message == d.message and e.shared_by == actor.id
            and stored_utc(e.shared_at) == to_utc_naive(d.shared_at))


def record_family_share(session: Session, actor: Actor, purpose: str, d: FamilyShareIn) -> ApplyResult:
    existing = session.get(FamilyShare, d.id)
    if existing is not None:
        if existing.tenant_id == actor.tenant_id and _same(existing, d, actor):
            return ApplyResult(d.id, True, existing.server_seq)
        return ApplyResult(d.id, False, code="id_conflict", detail="A different record already uses this id")

    decision = authorize(session, actor, "family:share",
                         Resource("learner_in_class", actor.tenant_id, d.class_section_id, d.learner_id), purpose)
    if not decision:
        return ApplyResult(d.id, False, code=f"forbidden_{decision.reason}",
                           detail="Not permitted to share updates for this learner")
    if purpose != FAMILY_PURPOSE:
        return ApplyResult(d.id, False, code="forbidden_purpose",
                           detail=f"Family updates are shared under the '{FAMILY_PURPOSE}' purpose")
    if not has_active_consent(session, d.learner_id, "family_communication"):
        return ApplyResult(d.id, False, code="consent_required",
                           detail="The family has not agreed to receive progress updates")

    seq = next_seq(session)
    session.add(FamilyShare(
        id=d.id, tenant_id=actor.tenant_id, learner_id=d.learner_id, class_section_id=d.class_section_id,
        period_days=d.period_days, note_count=d.note_count, language=d.language, channel=d.channel,
        message=d.message, shared_by=actor.id, device_id=actor.device_id,
        shared_at=to_utc_naive(d.shared_at),
        shared_offset_min=int(d.shared_at.utcoffset().total_seconds() // 60),
        server_seq=seq,
    ))
    session.add(AuditLog(
        tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id,
        action="family.share", entity="family_share", entity_id=d.id, purpose=purpose,
        request_id=actor.request_id, policy_version=decision.policy_version,
    ))
    session.flush()
    return ApplyResult(d.id, True, seq)
