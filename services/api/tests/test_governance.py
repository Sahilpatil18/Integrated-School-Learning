"""Sprint 2 governance spine: consent ledger, purpose codes, roster import,
audit (build guide §9, §16, exit criteria for S2)."""
from datetime import datetime

import pytest
from sqlalchemy import text

from app.db import database
from app.roster import _safe
from conftest import ARJUN, DISTRICT, HEAD, IST, MEENA, headers, learners_of, new_id, obs_payload

ADMIN = "school_administration"
SCHOOL = "00000000-0000-4000-8000-000000000101"


def consent_payload(learner_id, class_id, *, action="grant", purpose_code="instruction", revokes_id=None,
                    lang="mr", version="2027.1"):
    return {"id": new_id(), "learner_id": learner_id, "class_section_id": class_id, "action": action,
            "purpose_code": purpose_code, "notice_version": version, "notice_language": lang,
            "granted_by": "Sunita Pawar", "relationship": "mother",
            "effective_at": datetime(2026, 12, 8, 10, 0, tzinfo=IST).isoformat(),
            "evidence_ref": "Paper form 12", "revokes_id": revokes_id}


def grant(c, token, learner_id, class_id, **kw):
    body = consent_payload(learner_id, class_id, **kw)
    return c.post("/v1/consent", json=body, headers=headers(token, purpose=ADMIN, **{"Idempotency-Key": body["id"]}))


def post_note(c, token, learner_id, class_id):
    body = obs_payload(learner_id, class_id)
    return c.post("/v1/observations", json=body, headers=headers(token, **{"Idempotency-Key": body["id"]}))


def unconsented(c, token, class_id):
    """The seed leaves the last learner of each class without consent."""
    return learners_of(c, token, class_id)[-1]


def register(c, token, class_id):
    r = c.get(f"/v1/classes/{class_id}/consent-register", headers=headers(token, purpose=ADMIN))
    assert r.status_code == 200, r.text
    return {x["id"]: x["consent"] for x in r.json()["items"]}


# ------------------------------------------------------------------ consent gates evidence
def test_note_without_consent_is_refused(env):
    c, cls = env["client"], env["classes"]["3A"]
    r = post_note(c, MEENA, unconsented(c, MEENA, cls)["id"], cls)
    assert r.status_code == 422 and r.json()["code"] == "consent_required"


def test_granting_consent_unlocks_notes(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = unconsented(c, MEENA, cls)["id"]
    assert grant(c, MEENA, kid, cls).status_code == 201
    assert post_note(c, MEENA, kid, cls).status_code == 201


def test_withdrawal_stops_new_notes_but_keeps_history_and_corrections(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    first = obs_payload(kid, cls)
    assert c.post("/v1/observations", json=first, headers=headers(MEENA, **{"Idempotency-Key": first["id"]})).status_code == 201
    grant_row = register(c, MEENA, cls)[kid]["instruction"]["last"]
    body = consent_payload(kid, cls, action="revoke", revokes_id=grant_row["id"])
    r = c.post(f"/v1/consent/{grant_row['id']}/revoke", json=body,
               headers=headers(MEENA, purpose=ADMIN, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 201, r.text
    assert post_note(c, MEENA, kid, cls).json()["code"] == "consent_required"
    # The earlier note survives, and can still be corrected (accuracy is the family's right).
    assert c.get(f"/v1/observations/{first['id']}", headers=headers(MEENA)).status_code == 200
    fix = obs_payload(kid, cls, note="corrected", client_seq=2)
    r = c.post(f"/v1/observations/{first['id']}/supersede", json={"observation": fix},
               headers=headers(MEENA, **{"Idempotency-Key": fix["id"]}))
    assert r.status_code == 201
    # Withdrawing again is a conflict: that grant is no longer active.
    again = consent_payload(kid, cls, action="revoke", revokes_id=grant_row["id"])
    r = c.post(f"/v1/consent/{grant_row['id']}/revoke", json=again,
               headers=headers(MEENA, purpose=ADMIN, **{"Idempotency-Key": again["id"]}))
    assert r.status_code == 409 and r.json()["code"] == "not_active"


def test_purposes_are_separable(env):
    c, cls = env["client"], env["classes"]["3A"]
    reg = register(c, MEENA, cls)
    kid = learners_of(c, MEENA, cls)[1]["id"]
    # Seeded: this family withdrew family_communication but classroom notes continue.
    assert reg[kid]["instruction"]["active"] is True
    assert reg[kid]["family_communication"]["active"] is False
    assert reg[kid]["family_communication"]["last"]["action"] == "revoke"
    assert post_note(c, MEENA, kid, cls).status_code == 201


def test_model_improvement_is_off_by_default(env):
    c, cls = env["client"], env["classes"]["3A"]
    reg = register(c, MEENA, cls)
    off = [k for k, v in reg.items() if not v["model_improvement"]["active"]]
    assert len(off) >= len(reg) - 1   # only a family that separately agreed has it


# ------------------------------------------------------------------ consent rules
def test_consent_must_be_recorded_under_admin_purpose(env):
    c, cls = env["client"], env["classes"]["3A"]
    body = consent_payload(unconsented(c, MEENA, cls)["id"], cls)
    r = c.post("/v1/consent", json=body, headers=headers(MEENA, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 403 and r.json()["code"] == "forbidden_purpose"


def test_consent_needs_a_published_notice(env):
    c, cls = env["client"], env["classes"]["3A"]
    r = grant(c, MEENA, unconsented(c, MEENA, cls)["id"], cls, version="1999.9")
    assert r.status_code == 422 and r.json()["code"] == "unknown_notice"


def test_teacher_cannot_record_consent_outside_their_classes(env):
    c = env["client"]
    kid = unconsented(c, ARJUN, env["classes"]["3B"])["id"]
    assert grant(c, MEENA, kid, env["classes"]["3B"]).status_code == 403


def test_head_teacher_records_consent_school_wide_district_cannot(env):
    c = env["client"]
    kid = unconsented(c, ARJUN, env["classes"]["3B"])["id"]
    assert grant(c, HEAD, kid, env["classes"]["3B"]).status_code == 201
    body = consent_payload(kid, env["classes"]["3B"])
    r = c.post("/v1/consent", json=body, headers=headers(DISTRICT, purpose="district_planning",
                                                         **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 403


def test_consent_grant_is_idempotent(env):
    c, cls = env["client"], env["classes"]["3A"]
    body = consent_payload(unconsented(c, MEENA, cls)["id"], cls)
    h = headers(MEENA, purpose=ADMIN, **{"Idempotency-Key": body["id"]})
    r1, r2 = c.post("/v1/consent", json=body, headers=h), c.post("/v1/consent", json=body, headers=h)
    assert r1.status_code == r2.status_code == 201 and r1.json() == r2.json()


def test_consent_ledger_is_append_only(env):
    with pytest.raises(Exception, match="append-only"):
        with database.session() as s:
            s.execute(text("UPDATE consent SET action = 'grant'"))
    with pytest.raises(Exception, match="append-only"):
        with database.session() as s:
            s.execute(text("DELETE FROM consent"))


# ------------------------------------------------------------------ consent through offline sync
def test_offline_consent_then_note_in_one_sync_batch(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = unconsented(c, MEENA, cls)["id"]
    cons = consent_payload(kid, cls)
    note = obs_payload(kid, cls)
    body = {"device_id": "tablet-A", "cursor": 0, "push": [
        {"entity": "consent", "id": cons["id"], "op": "create", "purpose": ADMIN,
         "payload": {k: v for k, v in cons.items() if k != "id"}},
        {"entity": "observation", "id": note["id"], "op": "create",
         "payload": {k: v for k, v in note.items() if k != "id"}},
    ]}
    r = c.post("/v1/sync", json=body, headers=headers(MEENA)).json()
    assert {a["id"] for a in r["applied"]} == {cons["id"], note["id"]} and not r["rejected"]
    pulled = {ch["entity"] for ch in r["changes"]}
    assert {"consent", "consent_notice"} <= pulled


def test_sync_item_cannot_claim_a_purpose_the_role_lacks(env):
    c, cls = env["client"], env["classes"]["3A"]
    cons = consent_payload(unconsented(c, MEENA, cls)["id"], cls)
    body = {"device_id": "d", "cursor": 0, "push": [
        {"entity": "consent", "id": cons["id"], "op": "create", "purpose": "district_planning",
         "payload": {k: v for k, v in cons.items() if k != "id"}}]}
    r = c.post("/v1/sync", json=body, headers=headers(MEENA)).json()
    assert r["rejected"][0]["code"] == "purpose_not_permitted"


def test_note_queued_offline_for_unconsented_child_is_rejected_not_dropped(env):
    c, cls = env["client"], env["classes"]["3A"]
    note = obs_payload(unconsented(c, MEENA, cls)["id"], cls)
    body = {"device_id": "d", "cursor": 0, "push": [
        {"entity": "observation", "id": note["id"], "op": "create",
         "payload": {k: v for k, v in note.items() if k != "id"}}]}
    r = c.post("/v1/sync", json=body, headers=headers(MEENA)).json()
    assert r["rejected"][0]["code"] == "consent_required"


# ------------------------------------------------------------------ roster CSV import
CSV_OK = (
    "grade,section,roll_no,name,languages,dob_month\n"
    "4,A,1,Kiran Jadhav,mr;hi,2017-05\n"
    "4,A,2,Meera Kale,mr,2017-09\n"
)


def roster(c, token, csv, dry_run=True, purpose=ADMIN):
    return c.post(f"/v1/schools/{SCHOOL}/roster/import", json={"csv": csv, "dry_run": dry_run},
                  headers=headers(token, purpose=purpose))


def test_roster_dry_run_previews_without_writing(env):
    c = env["client"]
    r = roster(c, HEAD, CSV_OK)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["summary"]["new_classes"] == 1 and j["summary"]["new_learners"] == 2 and not j["applied"]
    with database.session() as s:
        assert s.execute(text(f"SELECT count(*) FROM class_section WHERE school_id = '{SCHOOL}'")).scalar() == 2


def test_roster_errors_are_line_numbered_and_block_commit(env):
    c = env["client"]
    bad = CSV_OK + "11,A,3,Too Old,mr,\n4,a,2,Duplicate Roll,mr,\n4,A,5,=HYPERLINK(\"x\"),mr,\n4,A,6,Ok Name,xx,2017-13\n"
    j = roster(c, HEAD, bad).json()
    cols = {(e["line"], e["column"]) for e in j["errors"]}
    assert (4, "grade") in cols and (5, "roll_no") in cols and (6, "name") in cols
    assert (7, "languages") in cols and (7, "dob_month") in cols
    r = roster(c, HEAD, bad, dry_run=False)
    assert r.status_code == 422 and r.json()["code"] == "roster_invalid"
    with database.session() as s:
        assert s.execute(text(f"SELECT count(*) FROM class_section WHERE school_id = '{SCHOOL}'")).scalar() == 2


def test_roster_commit_then_reimport_is_unchanged_and_renames_update(env):
    c = env["client"]
    assert roster(c, HEAD, CSV_OK, dry_run=False).json()["applied"] is True
    again = roster(c, HEAD, CSV_OK).json()["summary"]
    assert again["unchanged"] == 2 and again["new_learners"] == 0 and again["new_classes"] == 0
    renamed = roster(c, HEAD, CSV_OK.replace("Meera Kale", "Meera Kale-Patil")).json()
    assert renamed["summary"]["updated"] == 1
    partial = roster(c, HEAD, "grade,section,roll_no,name\n4,A,1,Kiran Jadhav\n").json()
    assert partial["summary"]["missing_from_file"] == 1     # reported, never removed
    export = c.get(f"/v1/schools/{SCHOOL}/roster/export", headers=headers(HEAD, purpose=ADMIN))
    assert export.status_code == 200 and "Kiran Jadhav" in export.text


def test_imported_learners_reach_the_teacher_after_assignment(env):
    c = env["client"]
    roster(c, HEAD, "grade,section,roll_no,name\n3,A,31,Nisha Patil\n", dry_run=False)
    names = [l["display_name"] for l in learners_of(c, MEENA, env["classes"]["3A"])]
    assert "Nisha Patil" in names


def test_only_head_teacher_imports_under_admin_purpose(env):
    c = env["client"]
    assert roster(c, MEENA, CSV_OK).status_code == 403
    assert roster(c, HEAD, CSV_OK, purpose="school_planning").status_code == 403


def test_export_defuses_spreadsheet_formulas():
    assert _safe("=cmd()") == "'=cmd()" and _safe("Asha") == "Asha"


# ------------------------------------------------------------------ audit and school overview
def test_audit_shows_actor_device_and_reading_it_is_audited(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = unconsented(c, MEENA, cls)["id"]
    body = consent_payload(kid, cls)
    c.post("/v1/consent", json=body, headers=headers(MEENA, purpose=ADMIN, device="tablet-09",
                                                     **{"Idempotency-Key": body["id"]}))
    j = c.get(f"/v1/schools/{SCHOOL}/audit?kind=consent", headers=headers(HEAD, purpose=ADMIN)).json()
    row = next(x for x in j["items"] if x["entity_id"] == body["id"])
    assert row["actor_name"] == "Meena Patil" and row["device_id"] == "tablet-09" and row["purpose"] == ADMIN
    j2 = c.get(f"/v1/schools/{SCHOOL}/audit?kind=audit", headers=headers(HEAD, purpose=ADMIN)).json()
    assert any(x["action"] == "audit.read" for x in j2["items"])


def test_teacher_cannot_read_audit_or_school_overview(env):
    c = env["client"]
    assert c.get(f"/v1/schools/{SCHOOL}/audit", headers=headers(MEENA, purpose=ADMIN)).status_code == 403
    assert c.get(f"/v1/schools/{SCHOOL}/overview", headers=headers(MEENA)).status_code == 403


def test_overview_counts_consent_gaps(env):
    c = env["client"]
    j = c.get(f"/v1/schools/{SCHOOL}/overview", headers=headers(HEAD, purpose="school_planning")).json()
    assert j["totals"]["classes"] == 2 and j["totals"]["consent_missing"] == 2
    assert {x["label"] for x in j["classes"]} == {"3A", "3B"} and len(j["notes_by_day"]) == 14


@pytest.mark.parametrize("method,path", [
    ("get", "/v1/consent/notices"),
    ("get", f"/v1/schools/{SCHOOL}/overview"),
    ("get", f"/v1/schools/{SCHOOL}/audit"),
    ("get", f"/v1/schools/{SCHOOL}/roster/export"),
])
def test_every_governance_endpoint_fails_closed_without_purpose(env, method, path):
    r = getattr(env["client"], method)(path, headers=headers(HEAD, purpose=None))
    assert r.status_code == 403 and r.json()["code"] == "purpose_required"
