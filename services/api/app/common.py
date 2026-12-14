"""Small helpers shared by the append-only modules (evidence, consent)."""
from __future__ import annotations

import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timezone

_ULID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def new_ulid(ms: int | None = None) -> str:
    """Server-minted ULID (time-ordered, 80 random bits)."""
    ms = int(time.time() * 1000) if ms is None else ms
    t = ""
    for _ in range(10):
        t = _ULID_ALPHABET[ms % 32] + t
        ms //= 32
    return t + "".join(secrets.choice(_ULID_ALPHABET) for _ in range(16))


@dataclass
class ApplyResult:
    id: str
    ok: bool
    server_seq: int | None = None
    code: str | None = None
    detail: str | None = None


def to_utc_naive(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def stored_utc(dt: datetime) -> datetime:
    # SQLite returns naive values; PostgreSQL returns aware ones.
    return dt.replace(tzinfo=None) if dt.tzinfo is None else to_utc_naive(dt)


def utc_iso(dt: datetime | None) -> str | None:
    return None if dt is None else stored_utc(dt).replace(tzinfo=timezone.utc).isoformat()
