"""Offline simulation (build guide §10.3): two devices, no network, reconnect
in different orders. Must pass on every commit."""
from __future__ import annotations

import pytest

from conftest import ARJUN, MEENA, headers, new_id, obs_payload


class Device:
    """A minimal stand-in for the teacher client: local store + outbox + cursor."""

    def __init__(self, client, token: str, device_id: str):
        self.client, self.token, self.device_id = client, token, device_id
        self.cursor = 0
        self.outbox: list[dict] = []
        self.observations: dict[str, dict] = {}   # id -> record (+ sync_state)
        self.learners: dict[str, dict] = {}
        self.enrolments: dict[str, dict] = {}
        self.rejected: dict[str, str] = {}
        self.client_seq = 0
        self.online = True

    # -- local, offline-safe actions -------------------------------------
    def record(self, learner_id: str, class_id: str, note: str) -> str:
        self.client_seq += 1
        p = obs_payload(learner_id, class_id, note=note, client_seq=self.client_seq)
        self.observations[p["id"]] = {**p, "sync_state": "queued"}
        self.outbox.append(p)
        return p["id"]

    def class_learners(self, class_id: str) -> list[str]:
        return sorted(e["learner_id"] for e in self.enrolments.values() if e["class_section_id"] == class_id)

    # -- sync ---------------------------------------------------------------
    def _call(self, push: list[dict], limit: int = 500) -> dict:
        body = {"device_id": self.device_id, "cursor": self.cursor,
                "push": [{"entity": "observation", "id": p["id"], "op": "create",
                          "payload": {k: v for k, v in p.items() if k != "id"}} for p in push],
                "pull": {"limit": limit}}
        r = self.client.post("/v1/sync", json=body, headers=headers(self.token, device=self.device_id))
        assert r.status_code == 200, r.text
        return r.json()

    def _apply(self, resp: dict) -> None:
        applied = {a["id"] for a in resp["applied"]}
        for rej in resp["rejected"]:
            self.rejected[rej["id"]] = rej["code"]
            if rej["id"] in self.observations:
                self.observations[rej["id"]]["sync_state"] = "rejected"
        done = applied | {r["id"] for r in resp["rejected"]}
        self.outbox = [p for p in self.outbox if p["id"] not in done]
        for oid in applied:
            self.observations[oid]["sync_state"] = "synced"
        for ch in resp["changes"]:
            if ch["entity"] == "observation":
                self.observations[ch["id"]] = {**ch["data"], "sync_state": "synced"}
            elif ch["entity"] == "learner":
                self.learners[ch["id"]] = ch["data"]
            elif ch["entity"] == "enrolment":
                self.enrolments[ch["id"]] = ch["data"]
        self.cursor = resp["cursor"]

    def sync(self, limit: int = 500, lose_first_response: bool = False) -> None:
        assert self.online
        if lose_first_response:
            self._call(self.outbox[:], limit)   # server applies it, the ack never arrives
        for _ in range(100):
            resp = self._call(self.outbox[:], limit)
            self._apply(resp)
            if not self.outbox and not resp["has_more"]:
                return
        raise AssertionError("sync did not converge")

    def synced_ids(self) -> set[str]:
        return {k for k, v in self.observations.items() if v["sync_state"] == "synced"}


@pytest.mark.parametrize("order", ["A_then_B", "B_then_A"])
def test_two_devices_offline_then_reconnect(env, order):
    c, cls = env["client"], env["classes"]["3A"]
    a, b = Device(c, MEENA, "tablet-A"), Device(c, ARJUN, "tablet-B")
    a.sync(); b.sync()
    kids = a.class_learners(cls)
    assert kids == b.class_learners(cls) and len(kids) == 6

    a.online = b.online = False
    a_ids = [a.record(kids[i], cls, f"A note {i}") for i in range(4)]
    b_ids = [b.record(kids[i], cls, f"B note {i}") for i in range(3)]   # same children, same class
    assert all(a.observations[i]["sync_state"] == "queued" for i in a_ids)

    a.online = b.online = True
    first, second = (a, b) if order == "A_then_B" else (b, a)
    first.sync(); second.sync(); first.sync()

    expected = set(a_ids) | set(b_ids)
    assert a.synced_ids() == expected
    assert b.synced_ids() == expected
    assert not a.outbox and not b.outbox and not a.rejected and not b.rejected
    assert a.cursor == b.cursor


def test_lost_ack_retry_does_not_duplicate(env):
    c, cls = env["client"], env["classes"]["3A"]
    a = Device(c, MEENA, "tablet-A")
    a.sync()
    kid = a.class_learners(cls)[0]
    ids = [a.record(kid, cls, f"n{i}") for i in range(3)]
    a.sync(lose_first_response=True)
    other = Device(c, ARJUN, "tablet-B"); other.sync()
    mine = [o for o in other.observations.values() if o["id"] in ids]
    assert len(mine) == 3


def test_paged_pull_delivers_everything(env):
    c, cls = env["client"], env["classes"]["3A"]
    a = Device(c, MEENA, "tablet-A"); a.sync()
    kid = a.class_learners(cls)[0]
    for i in range(25):
        a.record(kid, cls, f"n{i}")
    a.sync()
    fresh = Device(c, ARJUN, "tablet-new")
    fresh.sync(limit=4)   # tiny pages
    assert {k for k, v in fresh.observations.items() if v["class_section_id"] == cls} == a.synced_ids()
    assert len(fresh.class_learners(cls)) == 6


def test_rejected_item_is_reported_not_dropped_and_others_apply(env):
    c = env["client"]
    a = Device(c, MEENA, "tablet-A"); a.sync()
    cls = env["classes"]["3A"]
    good = a.record(a.class_learners(cls)[0], cls, "ok")
    bad = a.record(a.class_learners(cls)[1], env["classes"]["3B"], "class Meena does not teach")
    a.sync()
    assert a.observations[good]["sync_state"] == "synced"
    assert a.observations[bad]["sync_state"] == "rejected"
    assert a.rejected[bad].startswith("forbidden")


def test_pull_never_includes_other_classes(env):
    c = env["client"]
    b = Device(c, ARJUN, "tablet-B"); b.sync()
    b.record(b.class_learners(env["classes"]["3B"])[0], env["classes"]["3B"], "3B only")
    b.sync()
    a = Device(c, MEENA, "tablet-A"); a.sync()
    assert all(o["class_section_id"] == env["classes"]["3A"] for o in a.observations.values())
    assert set(a.learners) == set(a.class_learners(env["classes"]["3A"]))


def test_unsupported_entity_is_rejected(env):
    c = env["client"]
    r = c.post("/v1/sync", json={"device_id": "d", "cursor": 0,
                                 "push": [{"entity": "learner", "id": new_id(), "op": "create", "payload": {}}]},
               headers=headers(MEENA))
    assert r.json()["rejected"][0]["code"] == "unsupported_entity"
