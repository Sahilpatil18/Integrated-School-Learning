"""District view (build guide §9.1): how schools are doing, never how a child is.

Rules, all enforced here rather than in the client:
* learner-derived numbers only count children whose family agreed to
  ``aggregate_planning`` (the consent a district purpose depends on);
* any learner-derived count from 1 to SMALL_CELL-1 is withheld (``None``), and
  so is any percentage built on fewer than SMALL_CELL children;
* no names, no notes, no per-child rows. Staffing and activity facts about the
  school itself (classes, teachers, last activity) are shown as they are.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import config
from .common import stored_utc, utc_iso
from .consent import active_purposes
from .models import AppUser, AuditLog, ClassSection, ClassTeacher, Enrolment, FamilyShare, Observation, School
from .policy import Actor, Decision

DOMAINS = ("learning", "language", "social_emotional", "physical", "participation")


def k(n: int) -> int | None:
    """Small-cell suppression: 0 is safe to show, 1..SMALL_CELL-1 is not."""
    return n if n == 0 or n >= config.SMALL_CELL else None


def pct(part: int, whole: int) -> int | None:
    return round(100 * part / whole) if whole >= config.SMALL_CELL else None


def overview(s: Session, actor: Actor, d: Decision, purpose: str) -> dict:
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    month_ago = now - timedelta(days=30)
    weeks_from = now - timedelta(weeks=8)
    schools = s.execute(select(School).where(School.tenant_id == actor.tenant_id).order_by(School.name)).scalars().all()

    out, week_counts, domain_counts = [], [0] * 8, dict.fromkeys(DOMAINS, 0)
    totals = {"schools": len(schools), "classes": 0, "teachers": 0, "learners": 0, "planning_ok": 0,
              "noticed_30d": 0, "notes_30d": 0, "family_updated_30d": 0, "instruction_ok": 0,
              "classes_without_teacher": 0}

    for sc in schools:
        classes = s.execute(select(ClassSection).where(
            ClassSection.school_id == sc.id, ClassSection.academic_year == config.CURRENT_ACADEMIC_YEAR)).scalars().all()
        class_ids = [c.id for c in classes]
        staffed = set(s.execute(select(ClassTeacher.class_section_id)
                                .where(ClassTeacher.class_section_id.in_(class_ids))).scalars()) if class_ids else set()
        teachers = set(s.execute(select(ClassTeacher.user_id)
                                 .where(ClassTeacher.class_section_id.in_(class_ids))).scalars()) if class_ids else set()
        learners = list(set(s.execute(select(Enrolment.learner_id).where(
            Enrolment.class_section_id.in_(class_ids), Enrolment.end_date.is_(None))).scalars())) if class_ids else []
        active = active_purposes(s, learners)
        planning = {l for l in learners if "aggregate_planning" in active.get(l, set())}
        instruction = sum(1 for l in learners if "instruction" in active.get(l, set()))

        obs = s.execute(select(Observation.learner_id, Observation.observed_at, Observation.domain)
                        .where(Observation.class_section_id.in_(class_ids), Observation.observed_at >= weeks_from)
                        .where(Observation.learner_id.in_(planning))).all() if planning else []
        recent = [o for o in obs if stored_utc(o.observed_at) >= month_ago]
        for o in obs:
            week = int((now - stored_utc(o.observed_at)).days // 7)
            if 0 <= week < 8:
                week_counts[7 - week] += 1
        for o in recent:
            domain_counts[o.domain] = domain_counts.get(o.domain, 0) + 1
        noticed = {o.learner_id for o in recent}
        shared = {r.learner_id for r in s.execute(select(FamilyShare.learner_id, FamilyShare.shared_at)
                  .where(FamilyShare.learner_id.in_(planning))).all() if stored_utc(r.shared_at) >= month_ago} \
            if planning else set()
        staff_ids = list(s.execute(select(AppUser.id).where(AppUser.school_id == sc.id)).scalars())
        last = s.execute(select(func.max(AuditLog.at)).where(AuditLog.actor_id.in_(staff_ids))).scalar_one_or_none() \
            if staff_ids else None

        out.append({
            "id": sc.id, "name": sc.name, "medium": sc.medium,
            "classes": len(classes), "teachers": len(teachers),
            "classes_without_teacher": len(set(class_ids) - staffed),
            "learners": k(len(learners)),
            "planning_ok": k(len(planning)),
            "noticed_30d": k(len(noticed)),
            "noticed_pct": pct(len(noticed), len(planning)),
            "notes_30d": k(len(recent)),
            "family_updated_30d": k(len(shared)),
            "instruction_pct": pct(instruction, len(learners)),
            "last_activity": utc_iso(last),
        })
        totals["classes"] += len(classes)
        totals["teachers"] += len(teachers)
        totals["learners"] += len(learners)
        totals["planning_ok"] += len(planning)
        totals["noticed_30d"] += len(noticed)
        totals["notes_30d"] += len(recent)
        totals["family_updated_30d"] += len(shared)
        totals["instruction_ok"] += instruction
        totals["classes_without_teacher"] += len(set(class_ids) - staffed)

    s.add(AuditLog(tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id, action="district.read",
                   entity="tenant", entity_id=actor.tenant_id, purpose=purpose, request_id=actor.request_id,
                   policy_version=d.policy_version))
    return {
        "academic_year": config.CURRENT_ACADEMIC_YEAR,
        "small_cell": config.SMALL_CELL,
        "totals": {
            "schools": totals["schools"], "classes": totals["classes"], "teachers": totals["teachers"],
            "classes_without_teacher": totals["classes_without_teacher"],
            "learners": k(totals["learners"]), "planning_ok": k(totals["planning_ok"]),
            "noticed_30d": k(totals["noticed_30d"]), "noticed_pct": pct(totals["noticed_30d"], totals["planning_ok"]),
            "notes_30d": k(totals["notes_30d"]), "family_updated_30d": k(totals["family_updated_30d"]),
            "instruction_pct": pct(totals["instruction_ok"], totals["learners"]),
            "planning_pct": pct(totals["planning_ok"], totals["learners"]),
        },
        "schools": out,
        # Rolling 7-day windows, oldest first; each labelled by its last day.
        "notes_by_week": [{"week_end": (date.today() - timedelta(days=7 * (7 - i))).isoformat(), "count": k(c)}
                          for i, c in enumerate(week_counts)],
        "domains": [{"domain": dm, "count": k(domain_counts.get(dm, 0))} for dm in DOMAINS],
    }
