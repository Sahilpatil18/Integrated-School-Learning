"""Step 5 (build guide Slice 2, "Respond"): a teacher's decision on a suggested
next step, with its evidence, and the planned -> done | dropped state machine."""
from datetime import datetime

import pytest
from sqlalchemy import text

from app.db import database
from conftest import ARJUN, HEAD, IST, MEENA, headers, learners_of, new_id, obs_payload

CONCEPT = "MATH.3.NUM-04"
SCHOOL = "00000000-0000-4000-8000-000000000101"
RIGHTS = "data_rights"


def sync(c, token, push=(), cursor=0):
    r = c.post("/v1/sync", json={"device_id": "tablet-t", "cursor": cursor, "push": list(push)},
               headers=headers(token))
    assert r.status_code == 200, r.text
    return r.json()


def note(c, token, learner_id, class_id, concept=CONCEPT):
    p = obs_payload(learner_id, class_id, concept=concept)
    r = sync(c, token, [{"entity": "observation", "id": p["id"], "op": "create", "payload": p}])
    assert r["applied"], r
    return p["id"]


def step_item(class_id, members, *, decision="accepted", final_text=None, reason=None, sid=None,
              concept=CONCEPT, purpose=None):
    item = {"entity": "next_step", "id": sid or new_id(), "op": "create", "payload": {
        "class_section_id": class_id, "concept_id": concept, "kind": "reteach", "audience": "group",
        "rule_id": "reteach.support_group", "rule_version": "2027.01-v0", "confidence": "check",
        "language": "en", "suggested_text": "Re-teach this topic to a small group with objects.",
        "decision": decision, "final_text": final_text, "reason_code": reason,
        "learners": [{"learner_id": l, "evidence_ids": e} for l, e in members],
        "decided_at": datetime(2026, 12, 11, 10, 0, tzinfo=IST).isoformat()}}
    if purpose:
        item["purpose"] = purpose
    return item


def event_item(step_id, to_status, eid=None):
    return {"entity": "next_step_event", "id": eid or new_id(), "op": "create", "payload": {
        "next_step_id": step_id, "to_status": to_status,
        "at": datetime(2026, 12, 12, 15, 0, tzinfo=IST).isoformat()}}


@pytest.fixture()
def group(env):
    c, cls = env["client"], env["classes"]["3A"]
    kids = learners_of(c, MEENA, cls)
    members = [(k["id"], [note(c, MEENA, k["id"], cls)]) for k in kids[:2]]
    return c, cls, kids, members


def count(sql):
    with database.engine.connect() as conn:
        return conn.execute(text(sql)).scalar_one()


# ------------------------------------------------------------------ decisions
def test_accepted_step_is_recorded_with_its_group_and_shared_with_co_teacher(group):
    c, cls, kids, members = group
    item = step_item(cls, members)
    r = sync(c, MEENA, [item])
    assert [a["id"] for a in r["applied"]] == [item["id"]] and not r["rejected"]
    got = next(ch["data"] for ch in sync(c, ARJUN)["changes"] if ch["entity"] == "next_step")
    assert got["decision"] == "accepted" and got["final_text"] == got["suggested_text"]
    assert {m["learner_id"] for m in got["learners"]} == {m[0] for m in members}
    assert got["origin"] == "rule" and got["rule_version"] == "2027.01-v0"
    # Idempotent; a clash on the id is refused.
    assert sync(c, MEENA, [item])["applied"][0]["id"] == item["id"]
    clash = step_item(cls, members, sid=item["id"], decision="rejected", reason="not_now")
    assert sync(c, MEENA, [clash])["rejected"][0]["code"] == "id_conflict"


def test_rejection_needs_a_reason_and_edit_needs_text(group):
    c, cls, _, members = group
    assert sync(c, MEENA, [step_item(cls, members, decision="rejected")])["rejected"][0]["code"] == "reason_required"
    assert sync(c, MEENA, [step_item(cls, members, decision="rejected", reason="not_now")])["applied"]
    assert sync(c, MEENA, [step_item(cls, members, decision="edited")])["rejected"][0]["code"] == "text_required"
    r = sync(c, MEENA, [step_item(cls, members, decision="edited", final_text="  Use bundles of sticks.  ")])
    assert r["applied"]
    got = [ch["data"] for ch in r["changes"] if ch["entity"] == "next_step" and ch["data"]["decision"] == "edited"]
    assert got[0]["final_text"] == "Use bundles of sticks."
    # 'accepted' cannot smuggle in a different text.
    r = sync(c, MEENA, [step_item(cls, members, final_text="Something else")])
    assert r["rejected"][0]["code"] == "invalid_payload"


def test_no_step_without_evidence_and_evidence_must_match(env):
    c = env["client"]
    a, b = env["classes"]["3A"], env["classes"]["3B"]
    kids = learners_of(c, MEENA, a)
    assert sync(c, MEENA, [step_item(a, [(kids[0]["id"], [])])])["rejected"][0]["code"] == "evidence_required"
    # A note about another child, another topic, or another class is not evidence for this group.
    other_child = note(c, MEENA, kids[1]["id"], a)
    other_topic = note(c, MEENA, kids[0]["id"], a, concept="EVS.3.WAT-01")
    b_kid = learners_of(c, ARJUN, b)[0]["id"]
    other_class = note(c, ARJUN, b_kid, b)
    for bad in (other_child, other_topic, other_class, new_id()):
        r = sync(c, MEENA, [step_item(a, [(kids[0]["id"], [bad])])])
        assert r["rejected"][0]["code"] == "evidence_mismatch", bad


def test_group_must_be_enrolled_and_consented(group):
    c, cls, kids, members = group
    no_consent = kids[5]["id"]                    # seeded without any consent
    r = sync(c, MEENA, [step_item(cls, members + [(no_consent, [])])])
    assert r["rejected"][0]["code"] == "consent_required"


def test_child_from_another_class_cannot_join_the_group(env):
    c = env["client"]
    a, b = env["classes"]["3A"], env["classes"]["3B"]
    kid = learners_of(c, MEENA, a)[0]["id"]
    members = [(kid, [note(c, MEENA, kid, a)])]
    stranger = learners_of(c, ARJUN, b)[0]["id"]
    r = sync(c, MEENA, [step_item(a, members + [(stranger, [])])])
    assert r["rejected"][0]["code"] == "learner_not_in_class"


def test_only_the_class_teacher_under_instruction_purpose(group):
    c, cls, _, members = group
    r = sync(c, MEENA, [step_item(cls, members, purpose="family_communication")])
    assert r["rejected"][0]["code"] in ("forbidden_purpose", "purpose_not_permitted")
    # A head teacher reads counts, never plans for a child.
    r = c.post("/v1/sync", json={"device_id": "office", "cursor": 0, "push": [step_item(cls, members)]},
               headers=headers(HEAD, purpose="school_administration"))
    assert r.status_code == 200 and r.json()["rejected"][0]["code"].startswith("forbidden_")


# ------------------------------------------------------------------ state machine
def test_status_follows_the_allowed_graph(group):
    c, cls, _, members = group
    step = step_item(cls, members)
    sync(c, MEENA, [step])
    done = event_item(step["id"], "done")
    assert sync(c, MEENA, [done])["applied"]
    # Second device marks it done too, offline: same end state, one record.
    again = sync(c, ARJUN, [event_item(step["id"], "done")])
    assert again["applied"] and again["applied"][0]["server_seq"] == sync(c, MEENA, [done])["applied"][0]["server_seq"]
    assert count(f"SELECT count(*) FROM next_step_event WHERE next_step_id = '{step['id']}'") == 1
    # done -> dropped is not an allowed transition: refused with an explanation.
    r = sync(c, MEENA, [event_item(step["id"], "dropped")])
    assert r["rejected"][0]["code"] == "illegal_transition" and "done" in r["rejected"][0]["detail"]


def test_rejected_suggestion_has_no_status_to_change(group):
    c, cls, _, members = group
    step = step_item(cls, members, decision="rejected", reason="already_doing")
    sync(c, MEENA, [step])
    assert sync(c, MEENA, [event_item(step["id"], "done")])["rejected"][0]["code"] == "illegal_transition"
    assert sync(c, MEENA, [event_item(new_id(), "done")])["rejected"][0]["code"] == "unknown_step"


def test_next_steps_are_append_only(group):
    c, cls, _, members = group
    step = step_item(cls, members)
    sync(c, MEENA, [step])
    with database.engine.begin() as conn:
        for sql in (f"UPDATE next_step SET final_text = 'x' WHERE id = '{step['id']}'",
                    f"DELETE FROM next_step_learner WHERE next_step_id = '{step['id']}'"):
            with pytest.raises(Exception):
                with conn.begin_nested():
                    conn.execute(text(sql))


# ------------------------------------------------------------------ governance around it
def test_head_teacher_sees_counts_and_audit_not_text(group):
    c, cls, _, members = group
    step = step_item(cls, members)
    sync(c, MEENA, [step, event_item(step["id"], "done")])
    sync(c, MEENA, [step_item(cls, members, decision="rejected", reason="not_relevant")])
    ov = c.get(f"/v1/schools/{SCHOOL}/overview", headers=headers(HEAD, purpose="school_administration")).json()
    row = next(x for x in ov["classes"] if x["id"] == cls)
    assert (row["steps_planned_30d"], row["steps_done_30d"], row["steps_reviewed_30d"]) == (1, 1, 2)
    assert "Re-teach" not in str(ov)
    audit = c.get(f"/v1/schools/{SCHOOL}/audit?kind=notes",
                  headers=headers(HEAD, purpose="school_administration")).json()
    actions = {i["action"] for i in audit["items"]}
    assert {"nextstep.accept", "nextstep.reject", "nextstep.done"} <= actions


def test_family_copy_lists_steps_and_erasure_removes_the_child_only(group):
    c, cls, kids, members = group
    step = step_item(cls, members)
    sync(c, MEENA, [step])
    kid = kids[0]
    h = headers(HEAD, purpose=RIGHTS)
    acc = c.post(f"/v1/schools/{SCHOOL}/data-requests", headers=h, json={
        "id": new_id(), "learner_id": kid["id"], "kind": "access", "requested_by": "Parent",
        "relationship": "mother", "received_on": "2026-12-10"}).json()
    copy = c.get(f"/v1/data-requests/{acc['id']}/export", headers=h).json()
    assert len(copy["next_steps"]) == 1 and copy["next_steps"][0]["status"] == "planned"

    er = c.post(f"/v1/schools/{SCHOOL}/data-requests", headers=h, json={
        "id": new_id(), "learner_id": kid["id"], "kind": "erasure", "requested_by": "Parent",
        "relationship": "mother", "received_on": "2026-12-10"}).json()
    r = c.post(f"/v1/data-requests/{er['id']}/erase", json={"confirm_name": kid["display_name"]}, headers=h)
    assert r.status_code == 200 and r.json()["removed"]["next_steps"] == 1
    assert count(f"SELECT count(*) FROM next_step_learner WHERE learner_id = '{kid['id']}'") == 0
    # The other child's place in the group, and the decision itself, remain.
    assert count(f"SELECT count(*) FROM next_step_learner WHERE next_step_id = '{step['id']}'") == 1
    assert count(f"SELECT count(*) FROM next_step WHERE id = '{step['id']}'") == 1
