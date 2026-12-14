"""Consent ledger (build guide §9.3).

Append-only. A grant is one row; a withdrawal is a new row pointing at the
grant it closes. "Is consent active?" is always computed from the ledger
(latest row for the subject and purpose), so no service can read a stale
boolean. Shared by the REST endpoints and the sync push.
"""
from __future__ import annotations

from typing import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from .common import ApplyResult, stored_utc, to_utc_naive, utc_iso
from .models import AuditLog, Consent, ConsentNotice, next_seq
from .policy import Actor, Resource, authorize
from .schemas import ConsentIn

CONSENT_ADMIN_PURPOSE = "school_administration"


def latest_rows(session: Session, learner_ids: Iterable[str]) -> dict[tuple[str, str], Consent]:
    """Latest ledger row per (learner, purpose), in commit order."""
    ids = list(learner_ids)
    latest: dict[tuple[str, str], Consent] = {}
    if not ids:
        return latest
    for row in session.execute(
        select(Consent).where(Consent.subject_id.in_(ids)).order_by(Consent.server_seq)
    ).scalars():
        latest[(row.subject_id, row.purpose_code)] = row
    return latest


def active_purposes(session: Session, learner_ids: Iterable[str]) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {}
    for (lid, purpose), row in latest_rows(session, learner_ids).items():
        if row.action == "grant":
            out.setdefault(lid, set()).add(purpose)
    return out


def has_active_consent(session: Session, learner_id: str, purpose_code: str) -> bool:
    row = session.execute(
        select(Consent.action).where(Consent.subject_id == learner_id, Consent.purpose_code == purpose_code)
        .order_by(Consent.server_seq.desc()).limit(1)
    ).scalar_one_or_none()
    return row == "grant"


def consent_to_dict(c: Consent) -> dict:
    return {
        "id": c.id,
        "learner_id": c.subject_id,
        "purpose_code": c.purpose_code,
        "action": c.action,
        "notice_version": c.notice_version,
        "notice_language": c.notice_language,
        "granted_by": c.granted_by,
        "relationship": c.relationship,
        "effective_at": utc_iso(c.granted_at if c.action == "grant" else c.revoked_at),
        "revokes_id": c.revokes_id,
        "evidence_ref": c.evidence_ref,
        "recorded_by": c.recorded_by,
        "server_seq": c.server_seq,
    }


def notice_to_dict(n: ConsentNotice) -> dict:
    return {"version": n.version, "language": n.language, "title": n.title, "body": n.body,
            "purposes": n.purposes, "published_at": n.published_at}


def _same(existing: Consent, d: ConsentIn, actor: Actor) -> bool:
    eff = existing.granted_at if existing.action == "grant" else existing.revoked_at
    return (
        existing.subject_id == d.learner_id and existing.purpose_code == d.purpose_code
        and existing.action == d.action and existing.notice_version == d.notice_version
        and existing.notice_language == d.notice_language and existing.granted_by == d.granted_by
        and existing.relationship == d.relationship and existing.revokes_id == d.revokes_id
        and existing.evidence_ref == d.evidence_ref and existing.recorded_by == actor.id
        and eff is not None and stored_utc(eff) == to_utc_naive(d.effective_at)
    )


def record_consent(session: Session, actor: Actor, purpose: str, d: ConsentIn) -> ApplyResult:
    # 1. Idempotency.
    existing = session.get(Consent, d.id)
    if existing is not None:
        if existing.tenant_id == actor.tenant_id and _same(existing, d, actor):
            return ApplyResult(d.id, True, existing.server_seq)
        return ApplyResult(d.id, False, code="id_conflict", detail="A different record already uses this id")

    # 2. Authorisation: the right role, purpose and scope for this learner.
    decision = authorize(session, actor, "consent:write",
                         Resource("learner_in_class", actor.tenant_id, d.class_section_id, d.learner_id), purpose)
    if not decision:
        return ApplyResult(d.id, False, code=f"forbidden_{decision.reason}",
                           detail="Not permitted to record consent for this learner")
    if purpose != CONSENT_ADMIN_PURPOSE:
        return ApplyResult(d.id, False, code="forbidden_purpose",
                           detail=f"Consent is recorded under the '{CONSENT_ADMIN_PURPOSE}' purpose")

    # 3. The family can only agree to what the notice they heard actually says.
    notice = session.get(ConsentNotice, (d.notice_version, d.notice_language))
    if notice is None or notice.tenant_id != actor.tenant_id:
        return ApplyResult(d.id, False, code="unknown_notice",
                           detail=f"Notice {d.notice_version} ({d.notice_language}) is not published")
    if d.purpose_code not in notice.purposes:
        return ApplyResult(d.id, False, code="purpose_not_in_notice",
                           detail="This notice does not describe that purpose")

    # 4. A withdrawal must close the grant that is active right now.
    if d.action == "revoke":
        grant = session.get(Consent, d.revokes_id) if d.revokes_id else None
        if (grant is None or grant.tenant_id != actor.tenant_id or grant.action != "grant"
                or grant.subject_id != d.learner_id or grant.purpose_code != d.purpose_code):
            return ApplyResult(d.id, False, code="revokes_mismatch",
                               detail="A withdrawal must point at a grant for the same learner and purpose")
        latest = latest_rows(session, [d.learner_id]).get((d.learner_id, d.purpose_code))
        if latest is None or latest.id != grant.id:
            return ApplyResult(d.id, False, code="not_active", detail="That consent is no longer active")
    elif d.revokes_id is not None:
        return ApplyResult(d.id, False, code="invalid_payload", detail="A grant cannot revoke another row")

    # 5. Append.
    seq = next_seq(session)
    eff = to_utc_naive(d.effective_at)
    session.add(Consent(
        id=d.id, tenant_id=actor.tenant_id, subject_id=d.learner_id, purpose_code=d.purpose_code,
        action=d.action, notice_version=d.notice_version, notice_language=d.notice_language,
        granted_by=d.granted_by, relationship=d.relationship,
        granted_at=eff if d.action == "grant" else None,
        revoked_at=eff if d.action == "revoke" else None,
        revokes_id=d.revokes_id, evidence_ref=d.evidence_ref, recorded_by=actor.id,
        device_id=actor.device_id, server_seq=seq,
    ))
    session.add(AuditLog(
        tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id,
        action=f"consent.{d.action}", entity="consent", entity_id=d.id, purpose=purpose,
        request_id=actor.request_id, policy_version=decision.policy_version,
    ))
    session.flush()
    return ApplyResult(d.id, True, seq)
