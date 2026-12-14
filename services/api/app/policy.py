"""The single policy function every module calls (build guide §9.2).

RBAC decides the coarse capability; attribute checks decide the specific
record. Everything fails closed.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .models import ClassSection, ClassTeacher, Enrolment

POLICY_VERSION = "2027.01-s5"

ROLE_CAPABILITIES = {
    # plan:write = decide on a suggested next step. Only teachers hold it: the
    # teacher is the only write-authority on a child (build guide P5).
    "teacher": {"roster:read", "evidence:read", "evidence:write", "curriculum:read",
                "consent:read", "consent:write", "family:share", "plan:write"},
    # Head teachers manage enrolment paperwork, staffing and school aggregates,
    # but do not read individual learner evidence or family messages (§9.1).
    "head_teacher": {"roster:read", "curriculum:read", "consent:read", "consent:write",
                     "roster:import", "audit:read", "school:aggregate", "staff:assign",
                     # Answering a family's data request is the one time a head teacher
                     # sees a child's notes: under 'data_rights', audited, request-bound.
                     "dsr:handle"},
    # Counts across schools only; never a learner, never a small number.
    "district_officer": {"curriculum:read", "district:aggregate"},
}


@dataclass
class Actor:
    id: str
    tenant_id: str
    role: str
    school_id: str | None
    name: str
    device_id: str | None = None
    request_id: str | None = None
    allowed_purposes: set[str] = field(default_factory=set)


@dataclass
class Decision:
    allowed: bool
    reason: str
    policy_version: str = POLICY_VERSION

    def __bool__(self) -> bool:
        return self.allowed


@dataclass
class Resource:
    kind: str                      # "class_section" | "learner_in_class" | "curriculum" | "school" | "tenant"
    tenant_id: str | None = None
    class_section_id: str | None = None
    learner_id: str | None = None
    school_id: str | None = None


def taught_class_ids(session: Session, actor: Actor) -> set[str]:
    rows = session.execute(
        select(ClassTeacher.class_section_id)
        .join(ClassSection, ClassSection.id == ClassTeacher.class_section_id)
        .where(ClassTeacher.user_id == actor.id, ClassSection.tenant_id == actor.tenant_id)
    ).scalars()
    return set(rows)


def _scope_allows(session: Session, actor: Actor, res: Resource) -> bool:
    if res.kind == "curriculum":
        return True
    if res.kind == "tenant":
        return res.tenant_id == actor.tenant_id
    if res.kind == "school":
        return actor.school_id is not None and res.school_id == actor.school_id
    if res.class_section_id is None:
        return False
    if actor.role == "teacher":
        if res.class_section_id not in taught_class_ids(session, actor):
            return False
    elif actor.role == "head_teacher":
        cls = session.get(ClassSection, res.class_section_id)
        if cls is None or cls.school_id != actor.school_id:
            return False
    else:
        return False
    if res.kind == "learner_in_class":
        enrolled = session.execute(
            select(Enrolment.id).where(
                Enrolment.learner_id == res.learner_id,
                Enrolment.class_section_id == res.class_section_id,
                Enrolment.end_date.is_(None),
            )
        ).first()
        return enrolled is not None
    return True


def authorize(session: Session, actor: Actor, action: str, res: Resource, purpose: str) -> Decision:
    if res.tenant_id is not None and res.tenant_id != actor.tenant_id:
        return Decision(False, "tenant")
    if action not in ROLE_CAPABILITIES.get(actor.role, set()):
        return Decision(False, "capability")
    if purpose not in config.PURPOSES or purpose not in actor.allowed_purposes:
        return Decision(False, "purpose")
    if not _scope_allows(session, actor, res):
        return Decision(False, "scope")
    return Decision(True, "ok")
