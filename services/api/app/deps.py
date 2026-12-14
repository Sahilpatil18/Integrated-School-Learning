"""Request dependencies: identity, purpose header, tenant-scoped session."""
from __future__ import annotations

from typing import Iterator

from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .db import database
from .errors import Problem
from .models import AppUser
from .policy import Actor


def get_actor(
    request: Request,
    authorization: str | None = Header(default=None),
    x_device_id: str | None = Header(default=None),
) -> Actor:
    if config.AUTH_MODE != "dev":
        raise Problem(501, "auth_not_configured", "Identity provider not configured")
    if not authorization or not authorization.lower().startswith("bearer "):
        raise Problem(401, "unauthenticated", "Missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    with database.session() as s:
        user = s.execute(select(AppUser).where(AppUser.dev_token == token)).scalar_one_or_none()
    if user is None:
        raise Problem(401, "unauthenticated", "Unknown token")
    return Actor(
        id=user.id,
        tenant_id=user.tenant_id,
        role=user.role,
        school_id=user.school_id,
        name=user.name,
        device_id=x_device_id,
        request_id=getattr(request.state, "request_id", None),
        allowed_purposes=set(config.ROLE_PURPOSES.get(user.role, set())),
    )


def get_purpose(
    actor: Actor = Depends(get_actor),
    x_purpose_code: str | None = Header(default=None),
) -> str:
    """Every request declares why it wants data; missing or unpermitted fails closed."""
    if not x_purpose_code:
        raise Problem(403, "purpose_required", "X-Purpose-Code header is required")
    if x_purpose_code not in config.PURPOSES:
        raise Problem(403, "purpose_unknown", f"Unknown purpose code '{x_purpose_code}'")
    if x_purpose_code not in actor.allowed_purposes:
        raise Problem(403, "purpose_not_permitted", f"Role '{actor.role}' may not act under '{x_purpose_code}'")
    return x_purpose_code


def get_session(actor: Actor = Depends(get_actor)) -> Iterator[Session]:
    with database.session(tenant_id=actor.tenant_id) as s:
        yield s
