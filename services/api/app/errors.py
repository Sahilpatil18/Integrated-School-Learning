"""RFC 9457 problem+json errors (build guide §8)."""
from __future__ import annotations

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class Problem(Exception):
    def __init__(self, status: int, code: str, title: str, detail: str | None = None, extra: dict | None = None):
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.extra = extra or {}


def _body(request: Request, status: int, code: str, title: str, detail: str | None, extra: dict | None = None) -> dict:
    body = {
        "type": f"https://errors.school-platform.local/{code}",
        "title": title,
        "status": status,
        "detail": detail,
        "code": code,
        "trace_id": getattr(request.state, "request_id", None),
    }
    if extra:
        body.update(extra)
    return body


async def problem_handler(request: Request, exc: Problem) -> JSONResponse:
    return JSONResponse(
        _body(request, exc.status, exc.code, exc.title, exc.detail, exc.extra),
        status_code=exc.status,
        media_type="application/problem+json",
    )


async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        _body(request, 422, "validation_failed", "Request failed validation", None,
              {"errors": [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]}),
        status_code=422,
        media_type="application/problem+json",
    )
