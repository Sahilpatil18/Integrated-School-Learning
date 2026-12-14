"""Wire contracts. OpenAPI is generated from these (build guide §8)."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator

ULID_PATTERN = r"^[0-9A-HJKMNP-TV-Z]{26}$"
KEY_PATTERN = r"^[a-z0-9_]{1,64}$"

Domain = Literal["learning", "language", "social_emotional", "physical", "participation"]


class ObservationIn(BaseModel):
    id: str = Field(pattern=ULID_PATTERN, description="Client-generated ULID; makes retries idempotent")
    learner_id: str
    class_section_id: str
    concept_id: str = Field(max_length=40)
    domain: Domain
    noticed: str = Field(pattern=KEY_PATTERN, description="Controlled vocabulary key")
    context: Optional[str] = Field(default=None, pattern=KEY_PATTERN)
    note: Optional[str] = Field(default=None, max_length=1000)
    observed_at: datetime = Field(description="Client local time WITH offset, e.g. 2026-12-08T09:42:00+05:30")
    client_seq: int = Field(ge=0)
    supersedes_id: Optional[str] = Field(default=None, pattern=ULID_PATTERN)

    @field_validator("observed_at")
    @classmethod
    def _must_have_offset(cls, v: datetime) -> datetime:
        if v.tzinfo is None or v.utcoffset() is None:
            raise ValueError("observed_at must include a UTC offset")
        return v


class SupersedeIn(BaseModel):
    """A correction: a new observation that replaces an earlier one."""
    observation: ObservationIn


class ObservationCreated(BaseModel):
    id: str
    server_seq: int
    supersedes_id: Optional[str]


ConsentPurpose = Literal["instruction", "family_communication", "aggregate_planning", "model_improvement"]
Relationship = Literal["mother", "father", "guardian", "grandparent", "other"]


class ConsentIn(BaseModel):
    """One ledger row. A grant records what the family was told and agreed to;
    a revoke closes an earlier grant. Neither ever edits an existing row."""
    id: str = Field(pattern=ULID_PATTERN, description="Client-generated ULID; makes retries idempotent")
    learner_id: str
    class_section_id: str = Field(description="Class the learner is enrolled in; used for the scope check")
    action: Literal["grant", "revoke"]
    purpose_code: ConsentPurpose
    notice_version: str = Field(min_length=1, max_length=20)
    notice_language: str = Field(pattern=r"^[a-z]{2,3}$")
    granted_by: str = Field(min_length=2, max_length=200, description="Name of the person giving or withdrawing consent")
    relationship: Relationship
    effective_at: datetime = Field(description="Local time WITH offset")
    evidence_ref: Optional[str] = Field(default=None, max_length=200)
    revokes_id: Optional[str] = Field(default=None, pattern=ULID_PATTERN)

    @field_validator("effective_at")
    @classmethod
    def _must_have_offset(cls, v: datetime) -> datetime:
        if v.tzinfo is None or v.utcoffset() is None:
            raise ValueError("effective_at must include a UTC offset")
        return v

    @field_validator("granted_by")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("granted_by is required")
        return v


class FamilyShareIn(BaseModel):
    """Record of a progress update sent to a family. The text is composed and
    reviewed by the teacher on the device; the server keeps what was sent."""
    id: str = Field(pattern=ULID_PATTERN, description="Client-generated ULID; makes retries idempotent")
    learner_id: str
    class_section_id: str
    period_days: int = Field(ge=1, le=366)
    note_count: int = Field(ge=0, le=5000)
    language: str = Field(pattern=r"^[a-z]{2,3}$")
    channel: Literal["whatsapp", "sms", "print", "copy", "other"]
    message: str = Field(min_length=1, max_length=4000)
    shared_at: datetime = Field(description="Local time WITH offset")

    @field_validator("shared_at")
    @classmethod
    def _must_have_offset(cls, v: datetime) -> datetime:
        if v.tzinfo is None or v.utcoffset() is None:
            raise ValueError("shared_at must include a UTC offset")
        return v


class NextStepMember(BaseModel):
    learner_id: str
    evidence_ids: list[str] = Field(default_factory=list, max_length=60)


class NextStepIn(BaseModel):
    """A teacher's decision on a suggested next step. The suggestion was made by
    a rule on the device; the decision is the teacher's (build guide P5)."""
    id: str = Field(pattern=ULID_PATTERN, description="Client-generated ULID; makes retries idempotent")
    class_section_id: str
    concept_id: str = Field(max_length=40)
    kind: Literal["reteach", "practice", "stretch"]
    audience: Literal["group", "class"]
    rule_id: str = Field(pattern=r"^[a-z0-9_.-]{1,40}$")
    rule_version: str = Field(min_length=1, max_length=20)
    origin: Literal["rule"] = "rule"
    confidence: Literal["strong", "check"]
    language: str = Field(pattern=r"^[a-z]{2,3}$")
    suggested_text: str = Field(min_length=1, max_length=600)
    decision: Literal["accepted", "edited", "rejected"]
    final_text: Optional[str] = Field(default=None, max_length=600)
    reason_code: Optional[str] = Field(default=None, pattern=KEY_PATTERN)
    learners: list[NextStepMember] = Field(min_length=1, max_length=80)
    decided_at: datetime = Field(description="Local time WITH offset")

    @field_validator("decided_at")
    @classmethod
    def _must_have_offset(cls, v: datetime) -> datetime:
        if v.tzinfo is None or v.utcoffset() is None:
            raise ValueError("decided_at must include a UTC offset")
        return v


class NextStepEventIn(BaseModel):
    id: str = Field(pattern=ULID_PATTERN, description="Client-generated ULID; makes retries idempotent")
    next_step_id: str = Field(pattern=ULID_PATTERN)
    to_status: Literal["done", "dropped"]
    note: Optional[str] = Field(default=None, max_length=300)
    at: datetime = Field(description="Local time WITH offset")

    @field_validator("at")
    @classmethod
    def _must_have_offset(cls, v: datetime) -> datetime:
        if v.tzinfo is None or v.utcoffset() is None:
            raise ValueError("at must include a UTC offset")
        return v


class DataRequestIn(BaseModel):
    id: str = Field(pattern=ULID_PATTERN, description="Client-generated ULID; makes retries idempotent")
    learner_id: str
    kind: Literal["access", "correction", "erasure"]
    requested_by: str = Field(min_length=2, max_length=200)
    relationship: Relationship
    received_on: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    details: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("requested_by")
    @classmethod
    def _clean(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 2:
            raise ValueError("requested_by is required")
        return v


class EraseIn(BaseModel):
    confirm_name: str = Field(min_length=1, max_length=200)


class CloseRequestIn(BaseModel):
    outcome: Literal["completed", "declined"]
    note: Optional[str] = Field(default=None, max_length=2000)


class RosterImportIn(BaseModel):
    csv: str = Field(max_length=2_000_000)
    dry_run: bool = True


class PushItem(BaseModel):
    entity: str
    id: str
    op: Literal["create"]
    payload: dict[str, Any]
    # Each item may declare its own purpose (e.g. consent capture is
    # school_administration even inside a classroom sync). Defaults to the request's.
    purpose: Optional[str] = None


class PullSpec(BaseModel):
    entities: list[str] = Field(default_factory=lambda: [
        "class_section", "learner", "enrolment", "concept", "observation", "consent", "consent_notice",
        "family_share", "next_step", "next_step_event", "erasure"])
    limit: Optional[int] = None


class SyncRequest(BaseModel):
    device_id: str = Field(min_length=1, max_length=64)
    cursor: int = Field(ge=0)
    push: list[PushItem] = Field(default_factory=list)
    pull: PullSpec = Field(default_factory=PullSpec)


class Applied(BaseModel):
    id: str
    server_seq: int


class Rejected(BaseModel):
    id: str
    entity: str
    code: str
    detail: str


class Change(BaseModel):
    entity: str
    id: str
    server_seq: int
    data: dict[str, Any]


class SyncResponse(BaseModel):
    cursor: int
    applied: list[Applied]
    rejected: list[Rejected]
    conflicts: list[dict[str, Any]]
    changes: list[Change]
    has_more: bool
    # The classes this device may hold right now. When it changes (a teacher is
    # assigned to or removed from a class) the client drops what is no longer
    # in scope and pulls the new classes from the beginning.
    scope: list[str] = Field(default_factory=list)
