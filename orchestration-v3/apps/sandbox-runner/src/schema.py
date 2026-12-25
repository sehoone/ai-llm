"""sandbox-runner HTTP 계약 (ADR-0037 §3).

engine/sandbox 클라이언트(`SandboxClient`)와 1:1로 맞춘다 — 필드 변경 시 양쪽 동기화.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel


class ExecRequest(BaseModel):
    code: str
    tenant: str | None = None  # per-tenant 쿼터 집계 키(보통 user id) — ADR-0037 §4


class ExecResponse(BaseModel):
    status: str  # ok | error | timeout
    stdout: str = ""
    stderr: str = ""
    displays: list[dict[str, Any]] = []  # 플롯 등 rich output (mime→data) — Phase 2
