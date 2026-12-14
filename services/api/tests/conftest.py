import os
import random
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.seed import TEACHERS, seed, ulid

IST = timezone(timedelta(hours=5, minutes=30))
MEENA = TEACHERS[0][2]   # teaches 3A
ARJUN = TEACHERS[1][2]   # teaches 3A and 3B
HEAD = "dev-head-sunita"
DISTRICT = "dev-district-officer"


@pytest.fixture()
def env():
    url = os.getenv("TEST_DATABASE_URL", "sqlite://")
    app = create_app(url)
    info = seed(learners_per_class=6)
    client = TestClient(app)
    return {"client": client, "classes": info["classes"], "school2": info["school2"]}


def headers(token: str, purpose: str | None = "classroom_instruction", device: str = "dev-test", **extra) -> dict:
    h = {"Authorization": f"Bearer {token}", "X-Device-Id": device}
    if purpose:
        h["X-Purpose-Code"] = purpose
    h.update(extra)
    return h


_rng = random.Random(99)


def new_id() -> str:
    return ulid(_rng)


def obs_payload(learner_id: str, class_id: str, *, concept="EVS.3.INT-01", note="Used a local example",
                client_seq=1, oid: str | None = None) -> dict:
    return {
        "id": oid or new_id(),
        "learner_id": learner_id,
        "class_section_id": class_id,
        "concept_id": concept,
        "domain": "learning",
        "noticed": "explains_in_own_words",
        "context": "group_activity",
        "note": note,
        "observed_at": datetime(2026, 12, 8, 9, 42, tzinfo=IST).isoformat(),
        "client_seq": client_seq,
    }


def learners_of(client: TestClient, token: str, class_id: str) -> list[dict]:
    r = client.get(f"/v1/classes/{class_id}/learners", headers=headers(token))
    assert r.status_code == 200, r.text
    return r.json()["items"]
