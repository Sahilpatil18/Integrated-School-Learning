"""Step 4: families' data rights (copy / erasure) and the district view
(counts only, planning consent only, small numbers withheld)."""
from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import text

from app.db import database
from conftest import DISTRICT, HEAD, IST, MEENA, headers, learners_of, new_id

RIGHTS = "data_rights"
ADMIN = "school_administration"
SCHOOL = "00000000-0000-4000-8000-000000000101"
SCHOOL2 = "00000000-0000-4000-8000-000000000102"
RAHUL = "dev-teacher-rahul"


def note(c, token, learner_id, class_id, days_ago=1):
    body = {"id": new_id(), "learner_id": learner_id, "class_section_id": class_id, "concept_id": "EVS.3.INT-01",
            "domain": "learning", "noticed": "explains_in_own_words", "context": "group_activity",
            "note": "Explained it with the village well", "client_seq": 1,
            "observed_at": (datetime.now(IST) - timedelta(days=days_ago)).isoformat()}
    r = c.post("/v1/observations", json=body, headers=headers(token, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 201, r.text
    return body["id"]


def share(c, learner_id, class_id):
    item = {"entity": "family_share", "id": new_id(), "op": "create", "purpose": "family_communication", "payload": {
        "learner_id": learner_id, "class_section_id": class_id, "period_days": 14, "note_count": 1, "language": "mr",
        "channel": "print", "message": "Namaste!", "shared_at": datetime.now(IST).isoformat()}}
    r = c.post("/v1/sync", json={"device_id": "t", "cursor": 0, "push": [item]}, headers=headers(MEENA)).json()
    assert r["applied"], r


def new_request(c, learner_id, kind="access", token=HEAD, purpose=RIGHTS, school=SCHOOL):
    body = {"id": new_id(), "learner_id": learner_id, "kind": kind, "requested_by": "Lata  Kale",
            "relationship": "mother", "received_on": date.today().isoformat(), "details": "Asked at the gate"}
    return c.post(f"/v1/schools/{school}/data-requests", json=body, headers=headers(token, purpose=purpose))


def count(sql):
    with database.session() as s:
        return s.execute(text(sql)).scalar()


# ------------------------------------------------------------------ data requests
def test_request_is_recorded_with_a_due_date(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]
    r = new_request(c, kid["id"])
    assert r.status_code == 201, r.text
    j = r.json()
    assert j["status"] == "open" and j["requested_by"] == "Lata Kale" and j["learner_name"] == kid["display_name"]
    assert j["due_on"] == (date.today() + timedelta(days=30)).isoformat() and j["class_label"] == "3A"
    listed = c.get(f"/v1/schools/{SCHOOL}/data-requests", headers=headers(HEAD, purpose=RIGHTS)).json()
    assert [x["id"] for x in listed["items"]] == [j["id"]]


def test_access_copy_holds_everything_and_is_audited(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    nid = note(c, MEENA, kid, cls)
    share(c, kid, cls)
    req = new_request(c, kid).json()
    r = c.get(f"/v1/data-requests/{req['id']}/export", headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 200, r.text
    x = r.json()
    assert [n["id"] for n in x["notes"]] == [nid] and x["notes"][0]["author_name"] == "Meena Patil"
    assert x["consent"] and x["family_updates"][0]["message"] == "Namaste!"
    assert any(a["action"] == "observation.create" for a in x["access_log"])
    assert "Aadhaar or other national ID" in x["not_held"]
    assert count("SELECT count(*) FROM audit_log WHERE action = 'dsr.export'") == 1


def test_only_head_teacher_under_data_rights_handles_requests(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    assert new_request(c, kid, token=MEENA, purpose=ADMIN).status_code == 403
    r = new_request(c, kid, purpose=ADMIN)
    assert r.status_code == 403 and r.json()["code"] == "forbidden_purpose"
    r = c.get(f"/v1/schools/{SCHOOL2}/data-requests", headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 403 and r.json()["code"] == "forbidden_scope"


def test_learner_must_belong_to_the_school(env):
    c = env["client"]
    other = env["school2"]
    with database.session() as s:
        kid = s.execute(text(f"SELECT learner_id FROM enrolment WHERE class_section_id = '{other['class_id']}'")).scalar()
    r = new_request(c, kid)
    assert r.status_code == 404 and r.json()["code"] == "unknown_learner"


def test_copy_only_for_open_access_requests(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    er = new_request(c, kid, kind="erasure").json()
    r = c.get(f"/v1/data-requests/{er['id']}/export", headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 409 and r.json()["code"] == "wrong_kind"
    acc = new_request(c, kid).json()
    done = c.post(f"/v1/data-requests/{acc['id']}/close", json={"outcome": "completed", "note": "Given on paper"},
                  headers=headers(HEAD, purpose=RIGHTS))
    assert done.status_code == 200 and done.json()["status"] == "completed"
    r = c.get(f"/v1/data-requests/{acc['id']}/export", headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 409 and r.json()["code"] == "request_closed"


def test_declining_needs_a_reason_and_erasure_cannot_be_closed_as_done(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    er = new_request(c, kid, kind="erasure").json()
    url = f"/v1/data-requests/{er['id']}/close"
    r = c.post(url, json={"outcome": "completed"}, headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 409 and r.json()["code"] == "use_erase"
    r = c.post(url, json={"outcome": "declined", "note": "  "}, headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 422 and r.json()["code"] == "reason_required"
    r = c.post(url, json={"outcome": "declined", "note": "Records needed for an open safeguarding case"},
               headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 200 and r.json()["status"] == "declined"


def test_erasure_removes_notes_and_updates_but_keeps_consent_and_audit(env):
    c, cls = env["client"], env["classes"]["3A"]
    kids = learners_of(c, MEENA, cls)
    kid, other = kids[0], kids[2]
    note(c, MEENA, kid["id"], cls)
    note(c, MEENA, other["id"], cls)
    share(c, kid["id"], cls)
    before = c.post("/v1/sync", json={"device_id": "t", "cursor": 0}, headers=headers(MEENA)).json()["cursor"]
    consents_before = count(f"SELECT count(*) FROM consent WHERE subject_id = '{kid['id']}'")
    er = new_request(c, kid["id"], kind="erasure").json()

    r = c.post(f"/v1/data-requests/{er['id']}/erase", json={"confirm_name": "someone else"},
               headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 422 and r.json()["code"] == "confirm_mismatch"
    r = c.post(f"/v1/data-requests/{er['id']}/erase", json={"confirm_name": f"  {kid['display_name'].upper()} "},
               headers=headers(HEAD, purpose=RIGHTS))
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["status"] == "completed" and j["erased"] and j["removed"] == {"notes": 1, "family_updates": 1, "next_steps": 0}

    assert count(f"SELECT count(*) FROM observation WHERE learner_id = '{kid['id']}'") == 0
    assert count(f"SELECT count(*) FROM family_share WHERE learner_id = '{kid['id']}'") == 0
    assert count(f"SELECT count(*) FROM observation WHERE learner_id = '{other['id']}'") == 1
    assert count(f"SELECT count(*) FROM consent WHERE subject_id = '{kid['id']}'") == consents_before
    assert count(f"SELECT display_name FROM learner WHERE id = '{kid['id']}'") == "Erased record"
    assert count("SELECT count(*) FROM audit_log WHERE action = 'dsr.erase'") == 1
    assert kid["id"] not in {x["id"] for x in learners_of(c, MEENA, cls)}

    # The teacher's device is told to delete its copies.
    pulled = c.post("/v1/sync", json={"device_id": "t", "cursor": before}, headers=headers(MEENA)).json()["changes"]
    erasures = [ch for ch in pulled if ch["entity"] == "erasure"]
    assert [e["data"]["learner_id"] for e in erasures] == [kid["id"]]
    assert erasures[0]["server_seq"] == max(ch["server_seq"] for ch in pulled)   # applied last

    # No second request for an erased learner, and no more notes for them.
    assert new_request(c, kid["id"]).json()["code"] == "already_erased"


def test_append_only_still_holds_outside_an_erasure(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    note(c, MEENA, kid, cls)
    share(c, kid, cls)
    for table in ("observation", "family_share", "consent", "audit_log"):
        with pytest.raises(Exception, match="append-only"):
            with database.session() as s:
                s.execute(text(f"DELETE FROM {table}"))


# ------------------------------------------------------------------ district view
def district(c, purpose="district_planning", token=DISTRICT):
    return c.get("/v1/district/overview", headers=headers(token, purpose=purpose))


def test_district_sees_schools_not_children(env):
    c, cls = env["client"], env["classes"]["3A"]
    names = [x["display_name"] for x in learners_of(c, MEENA, cls)]
    r = district(c)
    assert r.status_code == 200, r.text
    j = r.json()
    assert {s["name"] for s in j["schools"]} == {"ZP Primary School, Demo Village", "ZP Primary School, Demo Hamlet"}
    body = r.text
    assert not any(n in body for n in names)
    assert count("SELECT count(*) FROM audit_log WHERE action = 'district.read'") == 1


def test_district_withholds_small_numbers(env):
    c = env["client"]
    other = env["school2"]
    with database.session() as s:
        kids = s.execute(text(f"SELECT learner_id FROM enrolment WHERE class_section_id = '{other['class_id']}'")).scalars().all()
    note(c, RAHUL, kids[0], other["class_id"])
    note(c, RAHUL, kids[1], other["class_id"])
    row = next(s for s in district(c).json()["schools"] if s["id"] == SCHOOL2)
    assert row["notes_30d"] is None and row["noticed_30d"] is None       # 2 < 5: withheld
    assert row["learners"] == 6 and row["planning_ok"] == 5               # 5 is shown
    assert row["noticed_pct"] == 40
    for _ in range(3):
        note(c, RAHUL, kids[2], other["class_id"])
    row = next(s for s in district(c).json()["schools"] if s["id"] == SCHOOL2)
    assert row["notes_30d"] == 5 and row["noticed_30d"] is None


def test_district_counts_only_planning_consent(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    for _ in range(5):
        note(c, MEENA, kid, cls)
    row = next(s for s in district(c).json()["schools"] if s["id"] == SCHOOL)
    assert row["notes_30d"] == 5
    reg = c.get(f"/v1/classes/{cls}/consent-register", headers=headers(HEAD, purpose=ADMIN)).json()
    grant = next(x for x in reg["items"] if x["id"] == kid)["consent"]["aggregate_planning"]["last"]
    body = {"id": new_id(), "learner_id": kid, "class_section_id": cls, "action": "revoke",
            "purpose_code": "aggregate_planning", "notice_version": "2027.1", "notice_language": "mr",
            "granted_by": "Lata Kale", "relationship": "mother", "effective_at": datetime.now(IST).isoformat(),
            "evidence_ref": None, "revokes_id": grant["id"]}
    r = c.post(f"/v1/consent/{grant['id']}/revoke", json=body,
               headers=headers(HEAD, purpose=ADMIN, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 201, r.text
    row = next(s for s in district(c).json()["schools"] if s["id"] == SCHOOL)
    assert row["notes_30d"] == 0


def test_only_district_officer_under_district_purpose(env):
    c = env["client"]
    assert district(c, purpose="school_planning", token=HEAD).status_code == 403
    assert district(c, purpose="classroom_instruction", token=MEENA).status_code == 403
    r = district(c, purpose="classroom_instruction")
    assert r.status_code == 403 and r.json()["code"] == "purpose_not_permitted"
