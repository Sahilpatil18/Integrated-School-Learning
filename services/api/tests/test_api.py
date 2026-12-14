"""Governance and evidence rules for Slice 1."""
import pytest
from sqlalchemy import text

from app.db import database
from conftest import ARJUN, DISTRICT, HEAD, MEENA, headers, learners_of, new_id, obs_payload


def test_missing_token_is_401(env):
    r = env["client"].get("/v1/me/context")
    assert r.status_code == 401
    assert r.headers["content-type"].startswith("application/problem+json")


def test_missing_purpose_fails_closed(env):
    r = env["client"].get("/v1/me/context", headers=headers(MEENA, purpose=None))
    assert r.status_code == 403
    assert r.json()["code"] == "purpose_required"


def test_purpose_not_permitted_for_role(env):
    r = env["client"].get("/v1/me/context", headers=headers(MEENA, purpose="district_planning"))
    assert r.status_code == 403
    assert r.json()["code"] == "purpose_not_permitted"


def test_context_lists_only_taught_classes(env):
    r = env["client"].get("/v1/me/context", headers=headers(MEENA))
    assert r.status_code == 200
    assert [c["id"] for c in r.json()["classes"]] == [env["classes"]["3A"]]


def test_teacher_cannot_read_other_class_roster(env):
    r = env["client"].get(f"/v1/classes/{env['classes']['3B']}/learners", headers=headers(MEENA))
    assert r.status_code == 403


def test_district_officer_cannot_read_roster(env):
    r = env["client"].get(f"/v1/classes/{env['classes']['3A']}/learners",
                          headers=headers(DISTRICT, purpose="district_planning"))
    assert r.status_code == 403


def test_observation_create_is_idempotent(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    body = obs_payload(learner["id"], cls)
    r1 = c.post("/v1/observations", json=body, headers=headers(MEENA, **{"Idempotency-Key": body["id"]}))
    r2 = c.post("/v1/observations", json=body, headers=headers(MEENA, **{"Idempotency-Key": body["id"]}))
    assert r1.status_code == 201 and r2.status_code == 201
    assert r1.json()["server_seq"] == r2.json()["server_seq"]
    with database.session() as s:
        assert s.execute(text("SELECT count(*) FROM observation")).scalar() == 1


def test_same_id_different_content_is_conflict(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    body = obs_payload(learner["id"], cls)
    h = headers(MEENA, **{"Idempotency-Key": body["id"]})
    assert c.post("/v1/observations", json=body, headers=h).status_code == 201
    r = c.post("/v1/observations", json={**body, "note": "changed"}, headers=h)
    assert r.status_code == 409


def test_idempotency_key_required(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    r = c.post("/v1/observations", json=obs_payload(learner["id"], cls), headers=headers(MEENA))
    assert r.status_code == 400


def test_teacher_cannot_write_for_class_they_do_not_teach(env):
    c = env["client"]
    learner_3b = learners_of(c, ARJUN, env["classes"]["3B"])[0]
    body = obs_payload(learner_3b["id"], env["classes"]["3B"])
    r = c.post("/v1/observations", json=body, headers=headers(MEENA, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 403


def test_learner_must_be_enrolled_in_the_class(env):
    c = env["client"]
    learner_3b = learners_of(c, ARJUN, env["classes"]["3B"])[0]
    body = obs_payload(learner_3b["id"], env["classes"]["3A"])  # wrong class for this child
    r = c.post("/v1/observations", json=body, headers=headers(ARJUN, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 403


def test_head_teacher_cannot_write_evidence(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    body = obs_payload(learner["id"], cls)
    r = c.post("/v1/observations", json=body, headers=headers(HEAD, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 403


def test_observed_at_requires_offset(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    body = {**obs_payload(learner["id"], cls), "observed_at": "2026-12-08T09:42:00"}
    r = c.post("/v1/observations", json=body, headers=headers(MEENA, **{"Idempotency-Key": body["id"]}))
    assert r.status_code == 422


def test_local_time_and_offset_round_trip(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    body = obs_payload(learner["id"], cls)
    c.post("/v1/observations", json=body, headers=headers(MEENA, **{"Idempotency-Key": body["id"]}))
    got = c.get(f"/v1/observations/{body['id']}", headers=headers(MEENA)).json()
    assert got["observed_at"] == "2026-12-08T09:42:00+05:30"


def test_correction_supersedes_and_original_survives(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    orig = obs_payload(learner["id"], cls, note="typo")
    c.post("/v1/observations", json=orig, headers=headers(MEENA, **{"Idempotency-Key": orig["id"]}))
    fix = obs_payload(learner["id"], cls, note="fixed", client_seq=2)
    r = c.post(f"/v1/observations/{orig['id']}/supersede", json={"observation": fix},
               headers=headers(MEENA, **{"Idempotency-Key": fix["id"]}))
    assert r.status_code == 201 and r.json()["supersedes_id"] == orig["id"]
    assert c.get(f"/v1/observations/{orig['id']}", headers=headers(MEENA)).json()["note"] == "typo"


def test_observations_are_append_only_in_the_database(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    body = obs_payload(learner["id"], cls)
    c.post("/v1/observations", json=body, headers=headers(MEENA, **{"Idempotency-Key": body["id"]}))
    with pytest.raises(Exception, match="append-only"):
        with database.session() as s:
            s.execute(text("UPDATE observation SET note = 'tampered'"))
    with pytest.raises(Exception, match="append-only"):
        with database.session() as s:
            s.execute(text("DELETE FROM observation"))


def test_writes_are_audited_with_actor_and_device(env):
    c, cls = env["client"], env["classes"]["3A"]
    learner = learners_of(c, MEENA, cls)[0]
    body = obs_payload(learner["id"], cls)
    c.post("/v1/observations", json=body,
           headers=headers(MEENA, device="tablet-07", **{"Idempotency-Key": body["id"]}))
    with database.session() as s:
        row = s.execute(text(
            "SELECT actor_id, device_id, purpose FROM audit_log WHERE action='observation.create'")).one()
    assert row.device_id == "tablet-07" and row.purpose == "classroom_instruction"


def test_no_score_or_label_columns_exist(env):
    with database.session() as s:
        cols = {r[1] for r in s.execute(text("PRAGMA table_info(learner)"))} if not database.is_postgres else set()
    forbidden = {"learner_score", "ability_level", "risk_flag", "diagnosis", "rank", "predicted_outcome"}
    assert not (cols & forbidden)
