"""Step 3: staffing (head teacher assigns teachers to classes) and family
updates (teacher shares a progress note with a consenting family)."""
from datetime import datetime

import pytest
from sqlalchemy import text

from app.db import database
from conftest import ARJUN, HEAD, IST, MEENA, headers, learners_of, new_id

ADMIN = "school_administration"
FAMILY = "family_communication"
SCHOOL = "00000000-0000-4000-8000-000000000101"
KAVITA = "dev-teacher-kavita"
KAVITA_ID = "00000000-0000-4000-8000-000000001005"
MEENA_ID = "00000000-0000-4000-8000-000000001001"
HEAD_ID = "00000000-0000-4000-8000-000000001003"


def share_item(learner_id, class_id, *, purpose=FAMILY, sid=None, message="Namaste! A short update."):
    sid = sid or new_id()
    return {"entity": "family_share", "id": sid, "op": "create", "purpose": purpose, "payload": {
        "learner_id": learner_id, "class_section_id": class_id, "period_days": 14, "note_count": 3,
        "language": "mr", "channel": "whatsapp", "message": message,
        "shared_at": datetime(2026, 12, 10, 16, 5, tzinfo=IST).isoformat()}}


def sync(c, token, push=(), cursor=0):
    r = c.post("/v1/sync", json={"device_id": "tablet-t", "cursor": cursor, "push": list(push)},
               headers=headers(token))
    assert r.status_code == 200, r.text
    return r.json()


# ------------------------------------------------------------------ family updates
def test_share_with_consenting_family_is_recorded_and_pulled(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]          # seeded with family_communication consent
    item = share_item(kid, cls)
    r = sync(c, MEENA, [item])
    assert [a["id"] for a in r["applied"]] == [item["id"]] and not r["rejected"]
    pulled = [ch for ch in r["changes"] if ch["entity"] == "family_share"]
    assert pulled and pulled[0]["data"]["message"] == "Namaste! A short update."
    assert pulled[0]["data"]["shared_local_day"] == "2026-12-10"
    # Another teacher of the same class sees it too (one record of what went home).
    assert any(ch["entity"] == "family_share" for ch in sync(c, ARJUN)["changes"])


def test_share_is_idempotent(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    item = share_item(kid, cls)
    a = sync(c, MEENA, [item])["applied"][0]
    b = sync(c, MEENA, [item])["applied"][0]
    assert a == b
    clash = share_item(kid, cls, sid=item["id"], message="Different text")
    assert sync(c, MEENA, [clash])["rejected"][0]["code"] == "id_conflict"


@pytest.mark.parametrize("index", [1, 3, 5])
def test_share_needs_family_communication_consent(env, index):
    # 1: family withdrew it; 3: never agreed to it; 5: no consent at all.
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[index]["id"]
    r = sync(c, MEENA, [share_item(kid, cls)])
    assert r["rejected"][0]["code"] == "consent_required" and not r["applied"]


def test_share_must_use_family_purpose(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    r = sync(c, MEENA, [share_item(kid, cls, purpose="classroom_instruction")])
    assert r["rejected"][0]["code"] == "forbidden_purpose"


def test_share_outside_own_class_is_refused(env):
    c = env["client"]
    cls = env["classes"]["3B"]
    kid = learners_of(c, ARJUN, cls)[0]["id"]
    r = sync(c, MEENA, [share_item(kid, cls)])
    assert r["rejected"][0]["code"] == "forbidden_scope"


def test_head_teacher_cannot_send_family_updates(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    r = c.post("/v1/sync", json={"device_id": "office", "cursor": 0, "push": [share_item(kid, cls)]},
               headers=headers(HEAD, purpose="school_planning")).json()
    assert r["rejected"][0]["code"] == "purpose_not_permitted"


def test_family_share_is_append_only(env):
    c, cls = env["client"], env["classes"]["3A"]
    sync(c, MEENA, [share_item(learners_of(c, MEENA, cls)[0]["id"], cls)])
    with pytest.raises(Exception, match="append-only"):
        with database.session() as s:
            s.execute(text("UPDATE family_share SET message = 'x'"))
    with pytest.raises(Exception, match="append-only"):
        with database.session() as s:
            s.execute(text("DELETE FROM family_share"))


def test_share_is_audited_and_counted_without_the_text(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    sync(c, MEENA, [share_item(kid, cls)])
    log = c.get(f"/v1/schools/{SCHOOL}/audit?kind=family", headers=headers(HEAD, purpose=ADMIN)).json()
    assert [i["action"] for i in log["items"]] == ["family.share"]
    ov = c.get(f"/v1/schools/{SCHOOL}/overview", headers=headers(HEAD, purpose="school_planning")).json()
    row = next(x for x in ov["classes"] if x["id"] == cls)
    assert row["family_updated_30d"] == 1 and row["family_ok"] == 3   # 6 learners: 0,2,4 agreed
    assert "Namaste" not in str(ov)


# ------------------------------------------------------------------ staffing
def staff(c):
    r = c.get(f"/v1/schools/{SCHOOL}/staff", headers=headers(HEAD, purpose=ADMIN))
    assert r.status_code == 200, r.text
    return r.json()


def assign(c, cls, uid, token=HEAD, purpose=ADMIN, method="put"):
    return getattr(c, method)(f"/v1/classes/{cls}/teachers/{uid}", headers=headers(token, purpose=purpose))


def test_staff_lists_teachers_and_their_classes(env):
    c = env["client"]
    s = staff(c)
    by = {t["name"]: t for t in s["teachers"]}
    assert set(by) == {"Meena Patil", "Arjun Shinde", "Kavita Deshpande"}
    assert by["Kavita Deshpande"]["classes"] == []
    assert len(by["Arjun Shinde"]["classes"]) == 2
    assert {x["label"] for x in s["classes"]} == {"3A", "3B"}


def test_assigning_a_teacher_gives_them_the_class_on_next_sync(env):
    c, cls = env["client"], env["classes"]["3B"]
    assert sync(c, KAVITA)["scope"] == []
    r = assign(c, cls, KAVITA_ID)
    assert r.status_code == 200 and r.json()["changed"] is True
    again = assign(c, cls, KAVITA_ID)
    assert again.json()["changed"] is False                  # idempotent
    s = sync(c, KAVITA)
    assert s["scope"] == [cls]
    assert sum(1 for ch in s["changes"] if ch["entity"] == "learner") == 6
    log = c.get(f"/v1/schools/{SCHOOL}/audit?kind=roster", headers=headers(HEAD, purpose=ADMIN)).json()
    assert [i["action"] for i in log["items"]].count("staff.assign") == 1


def test_unassigning_removes_access_immediately(env):
    c, cls = env["client"], env["classes"]["3A"]
    kid = learners_of(c, MEENA, cls)[0]["id"]
    before = sync(c, MEENA)
    assert assign(c, cls, MEENA_ID, method="delete").json()["changed"] is True
    after = sync(c, MEENA, cursor=before["cursor"])
    assert after["scope"] == [] and after["changes"] == []
    r = c.get(f"/v1/classes/{cls}/learners", headers=headers(MEENA))
    assert r.status_code == 403
    assert sync(c, MEENA, [share_item(kid, cls)])["rejected"][0]["code"] == "forbidden_scope"


def test_only_head_teacher_under_admin_purpose_can_assign(env):
    c, cls = env["client"], env["classes"]["3B"]
    assert assign(c, cls, KAVITA_ID, token=MEENA).status_code == 403
    r = assign(c, cls, KAVITA_ID, purpose="school_planning")
    assert r.status_code == 403 and r.json()["code"] == "forbidden_purpose"


def test_only_teachers_of_this_school_can_be_assigned(env):
    c, cls = env["client"], env["classes"]["3B"]
    r = assign(c, cls, HEAD_ID)
    assert r.status_code == 422 and r.json()["code"] == "not_a_teacher"
    assert assign(c, cls, "00000000-0000-4000-8000-000000009999").status_code == 404
