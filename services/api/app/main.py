"""HTTP API: Slice 1 surface (build guide Appendix C)."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import PlainTextResponse
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from . import config
from .common import stored_utc, utc_iso
from . import district, rights
from .consent import active_purposes, consent_to_dict, latest_rows, notice_to_dict, record_consent
from .db import database
from .deps import get_actor, get_purpose, get_session
from .errors import Problem, problem_handler, validation_handler
from .evidence import create_observation, observation_to_dict
from .models import (
    AppUser, AuditLog, ClassSection, ClassTeacher, Concept, Consent, ConsentNotice, Enrolment, FamilyShare,
    Learner, Observation, School, next_seq,
)
from .policy import Actor, Decision, Resource, authorize, taught_class_ids
from .respond import class_step_counts
from .roster import TEMPLATE, apply_import, export_csv, plan_import
from .schemas import (
    CloseRequestIn, ConsentIn, DataRequestIn, EraseIn, ObservationCreated, ObservationIn, RosterImportIn, SupersedeIn, SyncRequest, SyncResponse,
)
from .sync import _concept_dict, _learner_dict, run_sync


def create_app(database_url: str | None = None) -> FastAPI:
    database.configure(database_url or config.DATABASE_URL)
    database.init_schema()

    app = FastAPI(title="Integrated School Learning Platform API", version="0.1.0-slice1")
    app.add_exception_handler(Problem, problem_handler)
    app.add_exception_handler(RequestValidationError, validation_handler)

    @app.middleware("http")
    async def request_id(request: Request, call_next):
        request.state.request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
        response = await call_next(request)
        response.headers["X-Request-Id"] = request.state.request_id
        return response

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.get("/v1/me/context")
    def me_context(actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                   s: Session = Depends(get_session)):
        classes = []
        for cid in sorted(taught_class_ids(s, actor)):
            c = s.get(ClassSection, cid)
            classes.append({"id": c.id, "grade": c.grade, "section": c.section, "academic_year": c.academic_year})
        school = s.get(School, actor.school_id) if actor.school_id else None
        return {
            "actor": {"id": actor.id, "name": actor.name, "role": actor.role},
            "tenant_id": actor.tenant_id,
            "school": {"id": school.id, "name": school.name, "languages": school.languages} if school else None,
            "allowed_purposes": sorted(actor.allowed_purposes),
            "classes": classes,
        }

    @app.get("/v1/classes/{class_id}/learners")
    def class_learners(class_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                       s: Session = Depends(get_session)):
        d = authorize(s, actor, "roster:read", Resource("class_section", actor.tenant_id, class_id), purpose)
        if not d:
            raise Problem(403, f"forbidden_{d.reason}", "Not permitted to read this class")
        rows = s.execute(
            select(Learner).join(Enrolment, Enrolment.learner_id == Learner.id)
            .where(Enrolment.class_section_id == class_id, Enrolment.end_date.is_(None))
            .order_by(Learner.local_id)
        ).scalars()
        s.add(AuditLog(tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id,
                       action="roster.read", entity="class_section", entity_id=class_id, purpose=purpose,
                       request_id=actor.request_id, policy_version=d.policy_version))
        return {"items": [_learner_dict(l) for l in rows]}

    @app.get("/v1/concepts")
    def concepts(grade: Optional[int] = Query(default=None), subject: Optional[str] = Query(default=None),
                 actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                 s: Session = Depends(get_session)):
        q = select(Concept).order_by(Concept.code)
        if grade is not None:
            q = q.where(Concept.grade == grade)
        if subject:
            q = q.where(Concept.subject == subject)
        return {"items": [_concept_dict(c) for c in s.execute(q).scalars()]}

    def _create(s: Session, actor: Actor, purpose: str, body: ObservationIn, idem: Optional[str]):
        if not idem:
            raise Problem(400, "idempotency_key_required", "Idempotency-Key header is required")
        if idem != body.id:
            raise Problem(400, "idempotency_key_mismatch", "Idempotency-Key must equal the record id")
        r = create_observation(s, actor, purpose, body)
        if not r.ok:
            status = 409 if r.code == "id_conflict" else 403 if r.code.startswith("forbidden") else 422
            raise Problem(status, r.code, "Observation not recorded", r.detail)
        return ObservationCreated(id=r.id, server_seq=r.server_seq, supersedes_id=body.supersedes_id)

    @app.post("/v1/observations", status_code=201, response_model=ObservationCreated)
    def post_observation(body: ObservationIn, idempotency_key: Optional[str] = Header(default=None),
                         actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                         s: Session = Depends(get_session)):
        if body.supersedes_id is not None:
            raise Problem(400, "use_supersede", "Use POST /v1/observations/{id}/supersede for corrections")
        return _create(s, actor, purpose, body, idempotency_key)

    @app.post("/v1/observations/{obs_id}/supersede", status_code=201, response_model=ObservationCreated)
    def supersede(obs_id: str, body: SupersedeIn, idempotency_key: Optional[str] = Header(default=None),
                  actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                  s: Session = Depends(get_session)):
        data = body.observation.model_copy(update={"supersedes_id": obs_id})
        return _create(s, actor, purpose, data, idempotency_key)

    @app.get("/v1/observations/{obs_id}")
    def get_observation(obs_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                        s: Session = Depends(get_session)):
        o = s.get(Observation, obs_id)
        if o is None or o.tenant_id != actor.tenant_id:
            raise Problem(404, "not_found", "Observation not found")
        d = authorize(s, actor, "evidence:read", Resource("class_section", actor.tenant_id, o.class_section_id), purpose)
        if not d:
            raise Problem(404, "not_found", "Observation not found")  # don't leak existence
        return observation_to_dict(o)

    @app.post("/v1/sync", response_model=SyncResponse)
    def sync(req: SyncRequest, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
             s: Session = Depends(get_session)):
        return run_sync(s, actor, purpose, req)

    # ------------------------------------------------------------ governance helpers
    def _require(d: Decision, what: str) -> Decision:
        if not d:
            raise Problem(403, f"forbidden_{d.reason}", f"Not permitted to {what}")
        return d

    def _audit(s: Session, actor: Actor, action: str, entity: str, entity_id: str | None, purpose: str, d: Decision):
        s.add(AuditLog(tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id, action=action,
                       entity=entity, entity_id=entity_id, purpose=purpose, request_id=actor.request_id,
                       policy_version=d.policy_version))

    def _class_label(c: ClassSection) -> str:
        return f"{c.grade}{c.section}"

    # ------------------------------------------------------------ consent ledger
    @app.get("/v1/consent/notices")
    def consent_notices(actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                        s: Session = Depends(get_session)):
        rows = s.execute(select(ConsentNotice).where(ConsentNotice.tenant_id == actor.tenant_id)
                         .order_by(ConsentNotice.version, ConsentNotice.language)).scalars()
        return {"items": [notice_to_dict(n) for n in rows]}

    def _consent_write(s: Session, actor: Actor, purpose: str, body: ConsentIn, idem: Optional[str]):
        if not idem or idem != body.id:
            raise Problem(400, "idempotency_key_mismatch", "Idempotency-Key header must equal the record id")
        r = record_consent(s, actor, purpose, body)
        if not r.ok:
            status = 409 if r.code in ("id_conflict", "not_active") else 403 if r.code.startswith("forbidden") else 422
            raise Problem(status, r.code, "Consent not recorded", r.detail)
        return {"id": r.id, "server_seq": r.server_seq}

    @app.post("/v1/consent", status_code=201)
    def grant_consent(body: ConsentIn, idempotency_key: Optional[str] = Header(default=None),
                      actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                      s: Session = Depends(get_session)):
        if body.action != "grant":
            raise Problem(400, "use_revoke", "Use POST /v1/consent/{id}/revoke to withdraw consent")
        return _consent_write(s, actor, purpose, body, idempotency_key)

    @app.post("/v1/consent/{consent_id}/revoke", status_code=201)
    def revoke_consent(consent_id: str, body: ConsentIn, idempotency_key: Optional[str] = Header(default=None),
                       actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                       s: Session = Depends(get_session)):
        data = body.model_copy(update={"action": "revoke", "revokes_id": consent_id})
        return _consent_write(s, actor, purpose, data, idempotency_key)

    @app.get("/v1/learners/{learner_id}/consent")
    def learner_consent(learner_id: str, class_id: str = Query(...), actor: Actor = Depends(get_actor),
                        purpose: str = Depends(get_purpose), s: Session = Depends(get_session)):
        d = _require(authorize(s, actor, "consent:read",
                               Resource("learner_in_class", actor.tenant_id, class_id, learner_id), purpose),
                     "read consent for this learner")
        rows = s.execute(select(Consent).where(Consent.subject_id == learner_id)
                         .order_by(Consent.server_seq)).scalars().all()
        _audit(s, actor, "consent.read", "learner", learner_id, purpose, d)
        active = active_purposes(s, [learner_id]).get(learner_id, set())
        return {"learner_id": learner_id, "active": sorted(active), "ledger": [consent_to_dict(c) for c in rows]}

    @app.get("/v1/classes/{class_id}/consent-register")
    def consent_register(class_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                         s: Session = Depends(get_session)):
        d = _require(authorize(s, actor, "consent:read", Resource("class_section", actor.tenant_id, class_id),
                               purpose), "read this class's consent register")
        learners = s.execute(
            select(Learner).join(Enrolment, Enrolment.learner_id == Learner.id)
            .where(Enrolment.class_section_id == class_id, Enrolment.end_date.is_(None))
            .order_by(Learner.local_id)).scalars().all()
        latest = latest_rows(s, [l.id for l in learners])
        items = []
        for l in learners:
            per = {}
            for p in config.CONSENT_PURPOSES:
                row = latest.get((l.id, p))
                per[p] = {"active": bool(row and row.action == "grant"),
                          "last": consent_to_dict(row) if row else None}
            items.append({**_learner_dict(l), "consent": per})
        _audit(s, actor, "consent.read", "class_section", class_id, purpose, d)
        return {"class_id": class_id, "items": items}

    # ------------------------------------------------------------ school (head teacher)
    def _school_guard(s: Session, actor: Actor, school_id: str, capability: str, purpose: str, what: str) -> Decision:
        return _require(authorize(s, actor, capability, Resource("school", actor.tenant_id, school_id=school_id),
                                  purpose), what)

    @app.get("/v1/schools/{school_id}/overview")
    def school_overview(school_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                        s: Session = Depends(get_session)):
        _school_guard(s, actor, school_id, "school:aggregate", purpose, "view this school")
        school = s.get(School, school_id)
        classes = s.execute(select(ClassSection).where(
            ClassSection.school_id == school_id, ClassSection.academic_year == config.CURRENT_ACADEMIC_YEAR)
            .order_by(ClassSection.grade, ClassSection.section)).scalars().all()
        since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=14)
        out_classes, totals = [], {"learners": 0, "consent_ok": 0, "consent_missing": 0, "notes_7d": 0,
                                   "family_ok": 0, "family_updated_30d": 0, "steps_planned_30d": 0,
                                   "steps_done_30d": 0, "steps_reviewed_30d": 0}
        month_ago = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=30)
        day_counts: dict[str, int] = {}
        teachers_all: set[str] = set()
        week_ago = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=7)
        for c in classes:
            ids = list(s.execute(select(Enrolment.learner_id).where(
                Enrolment.class_section_id == c.id, Enrolment.end_date.is_(None))).scalars())
            active = active_purposes(s, ids)
            ok = sum(1 for i in ids if "instruction" in active.get(i, set()))
            fam_ok = sum(1 for i in ids if "family_communication" in active.get(i, set()))
            shared = {r.learner_id for r in s.execute(select(FamilyShare.learner_id, FamilyShare.shared_at)
                      .where(FamilyShare.class_section_id == c.id)).all() if stored_utc(r.shared_at) >= month_ago}
            fam_updated = len(shared & set(ids))
            teachers = list(s.execute(select(AppUser.name).join(ClassTeacher, ClassTeacher.user_id == AppUser.id)
                                      .where(ClassTeacher.class_section_id == c.id).order_by(AppUser.name)).scalars())
            teachers_all.update(teachers)
            steps = class_step_counts(s, c.id, month_ago)
            obs = s.execute(select(Observation.observed_at, Observation.observed_offset_min, Observation.learner_id)
                            .where(Observation.class_section_id == c.id, Observation.observed_at >= since)).all()
            recent = [o for o in obs if stored_utc(o.observed_at) >= week_ago]
            for o in obs:
                # Bucket by the teacher's local calendar day, not the UTC day.
                day = (stored_utc(o.observed_at) + timedelta(minutes=o.observed_offset_min)).date().isoformat()
                day_counts[day] = day_counts.get(day, 0) + 1
            out_classes.append({
                "id": c.id, "label": _class_label(c), "grade": c.grade, "section": c.section,
                "teachers": teachers, "learners": len(ids), "consent_ok": ok, "consent_missing": len(ids) - ok,
                "notes_7d": len(recent), "noticed_7d": len({o.learner_id for o in recent}),
                "family_ok": fam_ok, "family_updated_30d": fam_updated,
                **steps,
            })
            for k, v in steps.items():
                totals[k] += v
            totals["family_ok"] += fam_ok
            totals["family_updated_30d"] += fam_updated
            totals["learners"] += len(ids)
            totals["consent_ok"] += ok
            totals["consent_missing"] += len(ids) - ok
            totals["notes_7d"] += len(recent)
        today = datetime.now().date()   # server local date (the school's timezone in a pilot)
        days = [(today - timedelta(days=i)).isoformat() for i in range(13, -1, -1)]
        return {
            "school": {"id": school.id, "name": school.name, "district": school.district, "languages": school.languages},
            "academic_year": config.CURRENT_ACADEMIC_YEAR,
            "totals": {**totals, "classes": len(classes), "teachers": len(teachers_all)},
            "classes": out_classes,
            "notes_by_day": [{"day": d, "count": day_counts.get(d, 0)} for d in days],
        }

    # ------------------------------------------------------------ staffing (head teacher)
    def _staff_view(s: Session, school_id: str) -> dict:
        classes = s.execute(select(ClassSection).where(
            ClassSection.school_id == school_id, ClassSection.academic_year == config.CURRENT_ACADEMIC_YEAR)
            .order_by(ClassSection.grade, ClassSection.section)).scalars().all()
        class_ids = [c.id for c in classes]
        links = s.execute(select(ClassTeacher).where(ClassTeacher.class_section_id.in_(class_ids))).scalars().all() \
            if class_ids else []
        teachers = s.execute(select(AppUser).where(AppUser.school_id == school_id, AppUser.role == "teacher")
                             .order_by(AppUser.name)).scalars().all()
        week_ago = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=7)
        out = []
        for u in teachers:
            mine = [l.class_section_id for l in links if l.user_id == u.id]
            notes = s.execute(select(Observation.observed_at).where(Observation.author_id == u.id)).scalars().all()
            last = s.execute(select(func.max(AuditLog.at)).where(AuditLog.actor_id == u.id)).scalar_one_or_none()
            out.append({"id": u.id, "name": u.name, "classes": mine,
                        "notes_7d": sum(1 for n in notes if stored_utc(n) >= week_ago),
                        "last_active": utc_iso(last)})
        return {
            "teachers": out,
            "classes": [{"id": c.id, "label": _class_label(c), "grade": c.grade, "section": c.section,
                         "teacher_ids": [l.user_id for l in links if l.class_section_id == c.id]} for c in classes],
        }

    @app.get("/v1/schools/{school_id}/staff")
    def school_staff(school_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                     s: Session = Depends(get_session)):
        _school_guard(s, actor, school_id, "school:aggregate", purpose, "view staffing")
        return _staff_view(s, school_id)

    def _assign_guard(s: Session, actor: Actor, class_id: str, user_id: str, purpose: str):
        d = _require(authorize(s, actor, "staff:assign", Resource("class_section", actor.tenant_id, class_id), purpose),
                     "change who teaches this class")
        if purpose != "school_administration":
            raise Problem(403, "forbidden_purpose", "Staffing changes are made under 'school_administration'")
        cls = s.get(ClassSection, class_id)
        user = s.get(AppUser, user_id)
        if user is None or user.tenant_id != actor.tenant_id or user.school_id != cls.school_id:
            raise Problem(404, "unknown_teacher", "No such teacher in this school")
        if user.role != "teacher":
            raise Problem(422, "not_a_teacher", "Only teachers can be assigned to a class")
        return d, cls

    def _touch_class(s: Session, cls: ClassSection):
        # A new sequence number makes the change visible to every device's next pull.
        cls.server_seq = next_seq(s)

    @app.put("/v1/classes/{class_id}/teachers/{user_id}")
    def assign_teacher(class_id: str, user_id: str, actor: Actor = Depends(get_actor),
                       purpose: str = Depends(get_purpose), s: Session = Depends(get_session)):
        d, cls = _assign_guard(s, actor, class_id, user_id, purpose)
        exists = s.get(ClassTeacher, (class_id, user_id))
        if exists is None:
            s.add(ClassTeacher(class_section_id=class_id, user_id=user_id))
            _touch_class(s, cls)
            _audit(s, actor, "staff.assign", "class_section", f"{class_id}:{user_id}", purpose, d)
        s.flush()
        return {"changed": exists is None, **_staff_view(s, cls.school_id)}

    @app.delete("/v1/classes/{class_id}/teachers/{user_id}")
    def unassign_teacher(class_id: str, user_id: str, actor: Actor = Depends(get_actor),
                         purpose: str = Depends(get_purpose), s: Session = Depends(get_session)):
        d, cls = _assign_guard(s, actor, class_id, user_id, purpose)
        exists = s.get(ClassTeacher, (class_id, user_id))
        if exists is not None:
            s.execute(delete(ClassTeacher).where(ClassTeacher.class_section_id == class_id,
                                                 ClassTeacher.user_id == user_id))
            _touch_class(s, cls)
            _audit(s, actor, "staff.unassign", "class_section", f"{class_id}:{user_id}", purpose, d)
        s.flush()
        return {"changed": exists is not None, **_staff_view(s, cls.school_id)}

    @app.get("/v1/schools/{school_id}/roster/template", response_class=PlainTextResponse)
    def roster_template(school_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                        s: Session = Depends(get_session)):
        _school_guard(s, actor, school_id, "roster:import", purpose, "import rosters")
        return PlainTextResponse(TEMPLATE, media_type="text/csv")

    @app.post("/v1/schools/{school_id}/roster/import")
    def roster_import(school_id: str, body: RosterImportIn, actor: Actor = Depends(get_actor),
                      purpose: str = Depends(get_purpose), s: Session = Depends(get_session)):
        d = _school_guard(s, actor, school_id, "roster:import", purpose, "import rosters")
        if purpose != "school_administration":
            raise Problem(403, "forbidden_purpose", "Roster import is done under 'school_administration'")
        plan = plan_import(s, actor, body.csv)
        result = {"dry_run": body.dry_run, "summary": plan.summary(), "errors": plan.errors[:200],
                  "new_classes": plan.new_classes, "actions": plan.actions[:500], "missing": plan.missing[:200],
                  "applied": False}
        if not body.dry_run:
            if plan.errors:
                raise Problem(422, "roster_invalid", "The file has errors; nothing was imported",
                              f"{len(plan.errors)} error(s)", {"errors": plan.errors[:200]})
            apply_import(s, actor, plan, purpose, d.policy_version)
            result["applied"] = True
        return result

    @app.get("/v1/schools/{school_id}/roster/export", response_class=PlainTextResponse)
    def roster_export(school_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                      s: Session = Depends(get_session)):
        d = _school_guard(s, actor, school_id, "roster:import", purpose, "export rosters")
        _audit(s, actor, "roster.export", "school", school_id, purpose, d)
        return PlainTextResponse(export_csv(s, actor), media_type="text/csv",
                                 headers={"Content-Disposition": 'attachment; filename="roster.csv"'})

    @app.get("/v1/schools/{school_id}/audit")
    def school_audit(school_id: str, kind: Optional[str] = Query(default=None), limit: int = Query(default=60, le=200),
                     actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                     s: Session = Depends(get_session)):
        d = _school_guard(s, actor, school_id, "audit:read", purpose, "read the audit log")
        users = {u.id: u for u in s.execute(select(AppUser).where(AppUser.school_id == school_id)).scalars()}
        q = select(AuditLog).where(AuditLog.actor_id.in_(list(users))).order_by(AuditLog.id.desc())
        prefixes = {"notes": ("observation.", "nextstep."), "consent": ("consent.", "dsr."), "family": ("family.",),
                    "roster": ("roster.", "staff."), "audit": ("audit.",)}
        if kind in prefixes:
            q = q.where(or_(*(AuditLog.action.like(p + "%") for p in prefixes[kind])))
        rows = s.execute(q.limit(limit)).scalars().all()
        # Reading the audit log is itself audited.
        _audit(s, actor, "audit.read", "school", school_id, purpose, d)
        counts = dict(s.execute(select(AuditLog.action, func.count()).where(AuditLog.actor_id.in_(list(users)))
                                .group_by(AuditLog.action)).all())
        return {
            "items": [{
                "id": r.id, "at": utc_iso(r.at),
                "actor_name": users[r.actor_id].name if r.actor_id in users else r.actor_id,
                "actor_role": users[r.actor_id].role if r.actor_id in users else None,
                "action": r.action, "entity": r.entity, "entity_id": r.entity_id, "purpose": r.purpose,
                "device_id": r.device_id, "policy_version": r.policy_version,
            } for r in rows],
            "counts": counts,
        }

    # ------------------------------------------------------------ families' data rights (head teacher)
    @app.get("/v1/schools/{school_id}/data-requests")
    def data_requests(school_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                      s: Session = Depends(get_session)):
        return rights.list_requests(s, actor, school_id, purpose)

    @app.get("/v1/schools/{school_id}/learners")
    def school_learners(school_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                        s: Session = Depends(get_session)):
        return rights.school_learners(s, actor, school_id, purpose)

    @app.post("/v1/schools/{school_id}/data-requests", status_code=201)
    def new_data_request(school_id: str, body: DataRequestIn, actor: Actor = Depends(get_actor),
                         purpose: str = Depends(get_purpose), s: Session = Depends(get_session)):
        return rights.create_request(s, actor, school_id, purpose, body)

    @app.get("/v1/data-requests/{request_id}/export")
    def data_request_export(request_id: str, actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                            s: Session = Depends(get_session)):
        return rights.export(s, actor, request_id, purpose)

    @app.post("/v1/data-requests/{request_id}/erase")
    def data_request_erase(request_id: str, body: EraseIn, actor: Actor = Depends(get_actor),
                           purpose: str = Depends(get_purpose), s: Session = Depends(get_session)):
        return rights.erase(s, actor, request_id, purpose, body.confirm_name)

    @app.post("/v1/data-requests/{request_id}/close")
    def data_request_close(request_id: str, body: CloseRequestIn, actor: Actor = Depends(get_actor),
                           purpose: str = Depends(get_purpose), s: Session = Depends(get_session)):
        return rights.close(s, actor, request_id, purpose, body.outcome, body.note)

    # ------------------------------------------------------------ district (counts only)
    @app.get("/v1/district/overview")
    def district_overview(actor: Actor = Depends(get_actor), purpose: str = Depends(get_purpose),
                          s: Session = Depends(get_session)):
        d = _require(authorize(s, actor, "district:aggregate", Resource("tenant", actor.tenant_id), purpose),
                     "view district figures")
        if purpose != "district_planning":
            raise Problem(403, "forbidden_purpose", "District figures are read under 'district_planning'")
        return district.overview(s, actor, d, purpose)

    return app
