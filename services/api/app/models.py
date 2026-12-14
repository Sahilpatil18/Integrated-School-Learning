"""Domain model for Slice 1 (build guide §7).

Organising rule: record what was observed and what was decided, never a
verdict about a learner. There is deliberately NO learner_score,
ability_level, risk_flag, diagnosis, rank or predicted_outcome anywhere.
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    JSON, BigInteger, CheckConstraint, DateTime, ForeignKey, Integer, SmallInteger,
    String, Text, UniqueConstraint, insert, select,
)
from sqlalchemy.orm import Mapped, Session, mapped_column

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------- tenancy & org
class Tenant(Base):
    __tablename__ = "tenant"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))


class School(Base):
    __tablename__ = "school"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    district: Mapped[str] = mapped_column(String(100))
    medium: Mapped[str] = mapped_column(String(20))
    languages: Mapped[list] = mapped_column(JSON, default=list)
    # External identifiers (e.g. udise_code) live here, never as the primary key.
    external_refs: Mapped[dict] = mapped_column(JSON, default=dict)


class AppUser(Base):
    __tablename__ = "app_user"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    school_id: Mapped[str | None] = mapped_column(ForeignKey("school.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(40))
    preferred_language: Mapped[str] = mapped_column(String(10), default="en")
    # DEV ONLY: stand-in for an OIDC subject. Remove when the identity provider lands.
    dev_token: Mapped[str | None] = mapped_column(String(100), unique=True, nullable=True)


# ---------------------------------------------------------------- roster
class ClassSection(Base):
    __tablename__ = "class_section"
    id: Mapped[str] = mapped_column(String(26), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    school_id: Mapped[str] = mapped_column(ForeignKey("school.id"))
    grade: Mapped[int] = mapped_column(SmallInteger)
    section: Mapped[str] = mapped_column(String(10))
    academic_year: Mapped[str] = mapped_column(String(9))
    server_seq: Mapped[int] = mapped_column(BigInteger, index=True)


class ClassTeacher(Base):
    __tablename__ = "class_teacher"
    class_section_id: Mapped[str] = mapped_column(ForeignKey("class_section.id"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("app_user.id"), primary_key=True)


class Learner(Base):
    __tablename__ = "learner"
    id: Mapped[str] = mapped_column(String(26), primary_key=True)  # ULID
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    school_id: Mapped[str] = mapped_column(ForeignKey("school.id"))
    local_id: Mapped[str] = mapped_column(String(40))  # school-scoped roll number
    display_name: Mapped[str] = mapped_column(String(200))
    dob_month: Mapped[str | None] = mapped_column(String(7), nullable=True)  # YYYY-MM only
    languages: Mapped[list] = mapped_column(JSON, default=list)
    access_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    server_seq: Mapped[int] = mapped_column(BigInteger, index=True)
    # No Aadhaar, no national ID, no biometrics, no scores, no labels.


class Enrolment(Base):
    __tablename__ = "enrolment"
    id: Mapped[str] = mapped_column(String(26), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    learner_id: Mapped[str] = mapped_column(ForeignKey("learner.id"), index=True)
    class_section_id: Mapped[str] = mapped_column(ForeignKey("class_section.id"), index=True)
    start_date: Mapped[str] = mapped_column(String(10))
    end_date: Mapped[str | None] = mapped_column(String(10), nullable=True)
    server_seq: Mapped[int] = mapped_column(BigInteger, index=True)


# ---------------------------------------------------------------- curriculum
class Concept(Base):
    """Seed subset of the concept graph (build guide §11). Codes are stable."""
    __tablename__ = "concept"
    code: Mapped[str] = mapped_column(String(40), primary_key=True)
    grade: Mapped[int] = mapped_column(SmallInteger, index=True)
    subject: Mapped[str] = mapped_column(String(20))
    title: Mapped[dict] = mapped_column(JSON)  # {"en": ..., "hi": ...}
    prerequisites: Mapped[list] = mapped_column(JSON, default=list)
    misconceptions: Mapped[list] = mapped_column(JSON, default=list)
    release: Mapped[str] = mapped_column(String(20))
    server_seq: Mapped[int] = mapped_column(BigInteger, index=True)


# ---------------------------------------------------------------- evidence (append-only)
class Observation(Base):
    __tablename__ = "observation"
    __table_args__ = (
        CheckConstraint(
            "domain IN ('learning','language','social_emotional','physical','participation')",
            name="observation_domain_ck",
        ),
    )
    id: Mapped[str] = mapped_column(String(26), primary_key=True)  # client-generated ULID
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    learner_id: Mapped[str] = mapped_column(ForeignKey("learner.id"), index=True)
    class_section_id: Mapped[str] = mapped_column(ForeignKey("class_section.id"), index=True)
    concept_id: Mapped[str] = mapped_column(ForeignKey("concept.code"))
    domain: Mapped[str] = mapped_column(String(20))
    noticed: Mapped[str] = mapped_column(String(64))  # controlled vocabulary key
    context: Mapped[str | None] = mapped_column(String(40), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    observed_offset_min: Mapped[int] = mapped_column(SmallInteger)
    author_id: Mapped[str] = mapped_column(ForeignKey("app_user.id"))
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    supersedes_id: Mapped[str | None] = mapped_column(ForeignKey("observation.id"), nullable=True)
    client_seq: Mapped[int] = mapped_column(BigInteger)
    server_seq: Mapped[int] = mapped_column(BigInteger, unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ---------------------------------------------------------------- governance (append-only)
class ConsentNotice(Base):
    """A versioned consent notice in one language. Changing the wording means a
    new version, and families re-consent against it (build guide §9.3)."""
    __tablename__ = "consent_notice"
    version: Mapped[str] = mapped_column(String(20), primary_key=True)
    language: Mapped[str] = mapped_column(String(10), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    purposes: Mapped[dict] = mapped_column(JSON)  # purpose_code -> plain-language explanation
    published_at: Mapped[str] = mapped_column(String(10))
    server_seq: Mapped[int] = mapped_column(BigInteger, index=True)


class Consent(Base):
    """Consent ledger (build guide §9.3). Append-only: a grant is one row; a
    withdrawal is a NEW row (action='revoke') that points at the grant it
    closes. Active consent = the latest row for (subject, purpose) is a grant."""
    __tablename__ = "consent"
    __table_args__ = (CheckConstraint("action IN ('grant','revoke')", name="consent_action_ck"),)
    id: Mapped[str] = mapped_column(String(26), primary_key=True)  # client-generated ULID
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("learner.id"), index=True)
    purpose_code: Mapped[str] = mapped_column(String(40))
    action: Mapped[str] = mapped_column(String(10))
    notice_version: Mapped[str] = mapped_column(String(20))
    notice_language: Mapped[str] = mapped_column(String(10))
    granted_by: Mapped[str] = mapped_column(String(200))
    relationship: Mapped[str] = mapped_column(String(40))
    granted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revokes_id: Mapped[str | None] = mapped_column(ForeignKey("consent.id"), nullable=True)
    evidence_ref: Mapped[str | None] = mapped_column(String(200), nullable=True)
    recorded_by: Mapped[str] = mapped_column(ForeignKey("app_user.id"))
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    server_seq: Mapped[int] = mapped_column(BigInteger, unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class FamilyShare(Base):
    """A progress update a teacher shared with a learner's family (append-only).

    Keeps the exact text that left the school, so the school can always answer
    "what did we tell this family, when, and how?". Requires active
    family_communication consent at the time it is recorded."""
    __tablename__ = "family_share"
    __table_args__ = (
        CheckConstraint("channel IN ('whatsapp','sms','print','copy','other')", name="family_share_channel_ck"),
    )
    id: Mapped[str] = mapped_column(String(26), primary_key=True)  # client-generated ULID
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    learner_id: Mapped[str] = mapped_column(ForeignKey("learner.id"), index=True)
    class_section_id: Mapped[str] = mapped_column(ForeignKey("class_section.id"), index=True)
    period_days: Mapped[int] = mapped_column(SmallInteger)
    note_count: Mapped[int] = mapped_column(SmallInteger)
    language: Mapped[str] = mapped_column(String(10))
    channel: Mapped[str] = mapped_column(String(10))
    message: Mapped[str] = mapped_column(Text)
    shared_by: Mapped[str] = mapped_column(ForeignKey("app_user.id"))
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    shared_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    shared_offset_min: Mapped[int] = mapped_column(SmallInteger)
    server_seq: Mapped[int] = mapped_column(BigInteger, unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ---------------------------------------------------------------- respond: next steps (append-only)
class NextStep(Base):
    """A teacher's decision on a suggested next step (build guide Slice 2).

    The suggestion is produced by a rule on the teacher's device; this row keeps
    what was suggested, why (rule + evidence), and what the teacher decided:
    accepted, edited or rejected (with a reason code). Stored text never names a
    child: the group lives in ``next_step_learner`` so an erasure can remove one
    child without losing the rest of the record."""
    __tablename__ = "next_step"
    __table_args__ = (
        CheckConstraint("kind IN ('reteach','practice','stretch')", name="next_step_kind_ck"),
        CheckConstraint("audience IN ('group','class')", name="next_step_audience_ck"),
        CheckConstraint("origin IN ('rule','model')", name="next_step_origin_ck"),
        CheckConstraint("confidence IN ('strong','check')", name="next_step_confidence_ck"),
        CheckConstraint("decision IN ('accepted','edited','rejected')", name="next_step_decision_ck"),
    )
    id: Mapped[str] = mapped_column(String(26), primary_key=True)  # client-generated ULID
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    class_section_id: Mapped[str] = mapped_column(ForeignKey("class_section.id"), index=True)
    concept_id: Mapped[str] = mapped_column(ForeignKey("concept.code"))
    kind: Mapped[str] = mapped_column(String(10))
    audience: Mapped[str] = mapped_column(String(10))
    rule_id: Mapped[str] = mapped_column(String(40))
    rule_version: Mapped[str] = mapped_column(String(20))
    origin: Mapped[str] = mapped_column(String(10))
    confidence: Mapped[str] = mapped_column(String(10))
    language: Mapped[str] = mapped_column(String(10))
    suggested_text: Mapped[str] = mapped_column(Text)
    decision: Mapped[str] = mapped_column(String(10))
    final_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason_code: Mapped[str | None] = mapped_column(String(30), nullable=True)
    decided_by: Mapped[str] = mapped_column(ForeignKey("app_user.id"))
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_offset_min: Mapped[int] = mapped_column(SmallInteger)
    server_seq: Mapped[int] = mapped_column(BigInteger, unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class NextStepLearner(Base):
    """One child in a next step's group, with the notes that put them there."""
    __tablename__ = "next_step_learner"
    next_step_id: Mapped[str] = mapped_column(ForeignKey("next_step.id"), primary_key=True)
    learner_id: Mapped[str] = mapped_column(ForeignKey("learner.id"), primary_key=True, index=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    evidence_ids: Mapped[list] = mapped_column(JSON, default=list)


class NextStepEvent(Base):
    """A status change on an accepted step: planned -> done | dropped. Transitions
    are validated against an allowed graph (build guide §10, state machine)."""
    __tablename__ = "next_step_event"
    __table_args__ = (CheckConstraint("to_status IN ('done','dropped')", name="next_step_event_status_ck"),)
    id: Mapped[str] = mapped_column(String(26), primary_key=True)  # client-generated ULID
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    next_step_id: Mapped[str] = mapped_column(ForeignKey("next_step.id"), index=True)
    class_section_id: Mapped[str] = mapped_column(ForeignKey("class_section.id"), index=True)
    to_status: Mapped[str] = mapped_column(String(10))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey("app_user.id"))
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    at_offset_min: Mapped[int] = mapped_column(SmallInteger)
    server_seq: Mapped[int] = mapped_column(BigInteger, unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DataRequest(Base):
    """A family's request about their child's data: a copy (access), a
    correction, or erasure. A workflow record: its status changes."""
    __tablename__ = "data_request"
    __table_args__ = (
        CheckConstraint("kind IN ('access','correction','erasure')", name="data_request_kind_ck"),
        CheckConstraint("status IN ('open','completed','declined')", name="data_request_status_ck"),
    )
    id: Mapped[str] = mapped_column(String(26), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    school_id: Mapped[str] = mapped_column(ForeignKey("school.id"), index=True)
    learner_id: Mapped[str] = mapped_column(ForeignKey("learner.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    requested_by: Mapped[str] = mapped_column(String(200))
    relationship: Mapped[str] = mapped_column(String(40))
    received_on: Mapped[str] = mapped_column(String(10))
    due_on: Mapped[str] = mapped_column(String(10))
    details: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="open")
    outcome_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("app_user.id"))
    closed_by: Mapped[str | None] = mapped_column(ForeignKey("app_user.id"), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Erasure(Base):
    """Proof that a learner's records were erased, and the signal devices use
    to delete their local copies. While ``state`` is 'running' (inside the one
    transaction that erases), the database lets that learner's notes and family
    updates be deleted; at no other time."""
    __tablename__ = "erasure"
    id: Mapped[str] = mapped_column(String(26), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    learner_id: Mapped[str] = mapped_column(ForeignKey("learner.id"), index=True)
    request_id: Mapped[str] = mapped_column(ForeignKey("data_request.id"))
    state: Mapped[str] = mapped_column(String(10))
    removed: Mapped[dict] = mapped_column(JSON, default=dict)
    executed_by: Mapped[str] = mapped_column(ForeignKey("app_user.id"))
    executed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    server_seq: Mapped[int] = mapped_column(BigInteger, index=True)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenant.id"), index=True)
    actor_id: Mapped[str] = mapped_column(String(36))
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(60))
    entity: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    purpose: Mapped[str] = mapped_column(String(40))
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    policy_version: Mapped[str] = mapped_column(String(20))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# ---------------------------------------------------------------- global server sequence
class SeqCounter(Base):
    """One monotonic counter for every synced entity. Writers lock this row, so
    commit order equals sequence order and a pull cursor can never skip a row."""
    __tablename__ = "seq_counter"
    name: Mapped[str] = mapped_column(String(20), primary_key=True)
    value: Mapped[int] = mapped_column(BigInteger)


def ensure_seq_counter(conn) -> None:
    exists = conn.execute(select(SeqCounter.name).where(SeqCounter.name == "global")).first()
    if not exists:
        conn.execute(insert(SeqCounter).values(name="global", value=0))


def next_seq(session: Session) -> int:
    row = session.execute(
        select(SeqCounter).where(SeqCounter.name == "global").with_for_update()
    ).scalar_one()
    row.value += 1
    session.flush()
    return row.value
