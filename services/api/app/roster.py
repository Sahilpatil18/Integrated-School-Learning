"""Roster CSV import and export (build guide §16: the first integration worth
building). Every district can produce a CSV on day one.

Import is two-step and all-or-nothing: a dry run returns a full preview with
line-numbered errors; the commit applies only a file with no errors. Learners
missing from the file are reported, never removed: ending an enrolment is a
separate, deliberate act.
"""
from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .common import new_ulid
from .models import AuditLog, ClassSection, Enrolment, Learner, next_seq
from .policy import Actor

COLUMNS = {
    "grade": {"grade", "class", "std", "standard"},
    "section": {"section", "div", "division"},
    "roll_no": {"roll_no", "roll", "rollno", "roll number", "roll_number"},
    "name": {"name", "learner_name", "student_name", "full_name"},
    "languages": {"languages", "language", "home_languages"},
    "dob_month": {"dob_month", "birth_month"},
}
REQUIRED = ("grade", "section", "roll_no", "name")
# The 22 scheduled languages of India plus English, as ISO 639 codes.
LANG_CODES = {"as", "bn", "brx", "doi", "en", "gu", "hi", "kn", "kok", "ks", "mai", "ml", "mni", "mr",
              "ne", "or", "pa", "sa", "sat", "sd", "ta", "te", "ur"}
FORMULA_START = ("=", "+", "-", "@", "\t", "\r")
TEMPLATE = "grade,section,roll_no,name,languages,dob_month\n3,A,1,Aarav Pawar,mr;hi,2018-04\n"


@dataclass
class Row:
    line: int
    grade: int
    section: str
    roll: int
    name: str
    languages: list[str]
    dob_month: str | None

    @property
    def label(self) -> str:
        return f"{self.grade}{self.section}"

    @property
    def local_id(self) -> str:
        return f"{self.label}-{self.roll:02d}"


@dataclass
class Plan:
    rows: list[Row] = field(default_factory=list)
    errors: list[dict] = field(default_factory=list)
    actions: list[dict] = field(default_factory=list)
    new_classes: list[str] = field(default_factory=list)
    missing: list[dict] = field(default_factory=list)

    def summary(self) -> dict:
        count = lambda a: sum(1 for x in self.actions if x["action"] == a)  # noqa: E731
        return {"rows": len(self.rows), "new_classes": len(self.new_classes), "new_learners": count("new"),
                "updated": count("update"), "unchanged": count("unchanged"),
                "missing_from_file": len(self.missing), "errors": len(self.errors)}


def _err(plan: Plan, line: int, col: str, msg: str) -> None:
    plan.errors.append({"line": line, "column": col, "message": msg})


def parse(text: str) -> Plan:
    plan = Plan()
    text = text.lstrip("﻿")
    if not text.strip():
        _err(plan, 1, "", "The file is empty")
        return plan
    first = text.splitlines()[0]
    delimiter = max([",", ";", "\t"], key=first.count)
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    header = next(reader, [])
    index: dict[str, int] = {}
    for i, h in enumerate(header):
        key = h.strip().lower()
        for col, aliases in COLUMNS.items():
            if key in aliases and col not in index:
                index[col] = i
    missing = [c for c in REQUIRED if c not in index]
    if missing:
        _err(plan, 1, ",".join(missing), f"Missing column(s): {', '.join(missing)}")
        return plan

    seen: dict[tuple[int, str, int], int] = {}
    for n, cells in enumerate(reader, start=2):
        if not any(c.strip() for c in cells):
            continue
        if len(plan.rows) + len(plan.errors) >= config.ROSTER_IMPORT_MAX_ROWS:
            _err(plan, n, "", f"Too many rows; the limit is {config.ROSTER_IMPORT_MAX_ROWS} per file")
            break
        get = lambda col: cells[index[col]].strip() if col in index and index[col] < len(cells) else ""  # noqa: E731
        before = len(plan.errors)

        grade_s, section, roll_s, name = get("grade"), get("section").upper(), get("roll_no"), " ".join(get("name").split())
        grade = int(grade_s) if grade_s.isdigit() else 0
        if not 1 <= grade <= 10:
            _err(plan, n, "grade", f"Grade must be 1–10 (got '{grade_s}')")
        if not re.fullmatch(r"[A-Z]{1,3}", section):
            _err(plan, n, "section", f"Section must be 1–3 letters (got '{section}')")
        roll = int(roll_s) if roll_s.isdigit() else 0
        if not 1 <= roll <= 999:
            _err(plan, n, "roll_no", f"Roll number must be 1–999 (got '{roll_s}')")
        if len(name) < 2 or len(name) > 120:
            _err(plan, n, "name", "Name must be 2–120 characters")
        elif name.startswith(FORMULA_START):
            _err(plan, n, "name", "Name cannot start with = + - @ (spreadsheet formula)")
        elif any(ch.isdigit() for ch in name):
            _err(plan, n, "name", "Name should not contain digits")

        langs = [x.strip().lower() for x in re.split(r"[;|/ ]+", get("languages")) if x.strip()]
        bad = [x for x in langs if x not in LANG_CODES]
        if bad:
            _err(plan, n, "languages", f"Unknown language code(s): {', '.join(bad)}")
        dob = get("dob_month") or None
        if dob and not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])", dob):
            _err(plan, n, "dob_month", "Birth month must look like 2018-04 (month only, never a full date)")

        if len(plan.errors) == before:
            key = (grade, section, roll)
            if key in seen:
                _err(plan, n, "roll_no", f"Duplicate of line {seen[key]} ({grade}{section} roll {roll})")
            else:
                seen[key] = n
                plan.rows.append(Row(n, grade, section, roll, name, list(dict.fromkeys(langs)), dob))
    if not plan.rows and not plan.errors:
        _err(plan, 2, "", "No learner rows found")
    return plan


def _school_classes(session: Session, school_id: str) -> dict[str, ClassSection]:
    rows = session.execute(select(ClassSection).where(
        ClassSection.school_id == school_id, ClassSection.academic_year == config.CURRENT_ACADEMIC_YEAR)).scalars()
    return {f"{c.grade}{c.section}": c for c in rows}


def _enrolled(session: Session, class_ids: list[str]) -> dict[str, tuple[Learner, Enrolment]]:
    """Active enrolments for these classes, keyed by learner local_id."""
    if not class_ids:
        return {}
    rows = session.execute(
        select(Learner, Enrolment).join(Enrolment, Enrolment.learner_id == Learner.id)
        .where(Enrolment.class_section_id.in_(class_ids), Enrolment.end_date.is_(None))).all()
    return {l.local_id: (l, e) for l, e in rows}


def plan_import(session: Session, actor: Actor, text: str) -> Plan:
    plan = parse(text)
    if plan.errors:
        return plan
    classes = _school_classes(session, actor.school_id)
    current = _enrolled(session, [c.id for c in classes.values()])
    labels_in_file = set()
    for r in plan.rows:
        labels_in_file.add(r.label)
        if r.label not in classes and r.label not in plan.new_classes:
            plan.new_classes.append(r.label)
        found = current.get(r.local_id)
        if found is None:
            action = "new"
        else:
            l = found[0]
            changed = l.display_name != r.name or (r.languages and l.languages != r.languages) or (
                r.dob_month and l.dob_month != r.dob_month)
            action = "update" if changed else "unchanged"
        plan.actions.append({"line": r.line, "action": action, "class": r.label, "roll_no": r.roll,
                             "local_id": r.local_id, "name": r.name,
                             "previous_name": found[0].display_name if found and found[0].display_name != r.name else None})
    in_file = {r.local_id for r in plan.rows}
    for local_id, (l, e) in sorted(current.items()):
        label = local_id.split("-")[0]
        if label in labels_in_file and local_id not in in_file:
            plan.missing.append({"local_id": local_id, "name": l.display_name, "class": label})
    return plan


def apply_import(session: Session, actor: Actor, plan: Plan, purpose: str, policy_version: str) -> None:
    classes = _school_classes(session, actor.school_id)
    for label in plan.new_classes:
        grade, section = int(re.match(r"\d+", label).group()), re.sub(r"^\d+", "", label)
        c = ClassSection(id=new_ulid(), tenant_id=actor.tenant_id, school_id=actor.school_id, grade=grade,
                         section=section, academic_year=config.CURRENT_ACADEMIC_YEAR, server_seq=next_seq(session))
        session.add(c)
        classes[label] = c
    session.flush()
    current = _enrolled(session, [c.id for c in classes.values()])
    today = date.today().isoformat()
    for r in plan.rows:
        found = current.get(r.local_id)
        if found is None:
            lid = new_ulid()
            session.add(Learner(id=lid, tenant_id=actor.tenant_id, school_id=actor.school_id, local_id=r.local_id,
                                display_name=r.name, dob_month=r.dob_month, languages=r.languages,
                                server_seq=next_seq(session)))
            session.flush()
            session.add(Enrolment(id=new_ulid(), tenant_id=actor.tenant_id, learner_id=lid,
                                  class_section_id=classes[r.label].id, start_date=today,
                                  server_seq=next_seq(session)))
        else:
            l = found[0]
            changed = False
            if l.display_name != r.name:
                l.display_name, changed = r.name, True
            if r.languages and l.languages != r.languages:
                l.languages, changed = r.languages, True
            if r.dob_month and l.dob_month != r.dob_month:
                l.dob_month, changed = r.dob_month, True
            if changed:
                l.server_seq = next_seq(session)   # devices pick up the new name on next sync
    session.add(AuditLog(tenant_id=actor.tenant_id, actor_id=actor.id, device_id=actor.device_id,
                         action="roster.import", entity="school", entity_id=actor.school_id, purpose=purpose,
                         request_id=actor.request_id, policy_version=policy_version))
    session.flush()


def _safe(cell: str) -> str:
    # Defuse spreadsheet formula injection on export.
    return "'" + cell if cell.startswith(FORMULA_START) else cell


def export_csv(session: Session, actor: Actor) -> str:
    classes = _school_classes(session, actor.school_id)
    current = _enrolled(session, [c.id for c in classes.values()])
    by_id = {c.id: c for c in classes.values()}
    out = io.StringIO()
    w = csv.writer(out, lineterminator="\n")
    w.writerow(["grade", "section", "roll_no", "name", "languages", "dob_month"])
    rows = []
    for local_id, (l, e) in current.items():
        c = by_id[e.class_section_id]
        roll = local_id.rsplit("-", 1)[-1]
        rows.append((c.grade, c.section, int(roll) if roll.isdigit() else roll, l.display_name,
                     ";".join(l.languages or []), l.dob_month or ""))
    for row in sorted(rows, key=lambda x: (x[0], x[1], x[2] if isinstance(x[2], int) else 0)):
        w.writerow([row[0], row[1], row[2], _safe(row[3]), row[4], row[5]])
    return out.getvalue()
