"""sandbox-runner HTTP 클라이언트 (ADR-0037 §1·§3).

세션(=대화 thread) 단위로 격리 컨테이너에서 Python을 실행한다. engine 경계(ADR-0005):
`SandboxConfig` 값만 — DB·domains·FastAPI 비의존. runner가 세션 없으면 lazy 생성한다.

핸들러는 chat_graph tools 노드에서 `asyncio.to_thread`로 호출되므로(동기·블로킹 격리)
여기서는 동기 `httpx.Client`를 쓴다 — 다른 대화 코루틴을 막지 않는다.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

import httpx

logger = logging.getLogger(__name__)


class SandboxBusy(Exception):
    """풀 포화·쿼터 초과 등으로 실행 슬롯을 받지 못함 (runner 503). 호출부가 degrade 처리."""


@dataclass(frozen=True, slots=True)
class SandboxConfig:
    """runner 좌표·한도. 도메인이 settings에서 값으로 주입(ADR-0005·0018)."""

    base_url: str
    exec_timeout_s: float = 30.0
    connect_timeout_s: float = 5.0


@dataclass(frozen=True, slots=True)
class ExecResult:
    """단일 실행 결과. `displays`는 플롯 등 rich output(mime→data) — Phase 2에서 아티팩트로."""

    status: str  # ok | error | timeout
    stdout: str = ""
    stderr: str = ""
    displays: list[dict[str, Any]] = field(default_factory=list)


class SandboxClient:
    """sandbox-runner로 코드 실행을 위임하는 클라이언트."""

    def __init__(self, config: SandboxConfig) -> None:
        self._cfg = config

    def exec(self, *, session_id: str, code: str, tenant: str | None = None) -> ExecResult:
        """세션 컨테이너에서 코드를 실행하고 결과를 정규화해 반환.

        `tenant`(보통 user id)는 runner의 per-tenant 동시 세션 쿼터 집계에 쓰인다(ADR-0037 §4).
        네트워크·타임아웃 오류는 예외를 던지지 않고 `ExecResult(status=error|timeout)`로
        변환한다 — 도구 핸들러가 모델에 되돌려 복구 기회를 주기 위함(chat_graph tools 노드 관례).
        단 풀 포화·쿼터 초과(503)는 `SandboxBusy`로 올려 호출부가 backpressure degrade를 구분하게 한다.
        """
        url = f"{self._cfg.base_url.rstrip('/')}/v1/sessions/{session_id}/exec"
        timeout = httpx.Timeout(self._cfg.exec_timeout_s, connect=self._cfg.connect_timeout_s)
        logger.info(
            "sandbox_exec_start", extra={"session_id": session_id, "code_len": len(code)}
        )
        payload: dict[str, Any] = {"code": code}
        if tenant is not None:
            payload["tenant"] = tenant
        try:
            resp = httpx.post(url, json=payload, timeout=timeout)
            if resp.status_code == 503:
                raise SandboxBusy(resp.text or "sandbox_busy")
            resp.raise_for_status()
            data = resp.json()
            result = ExecResult(
                status=str(data.get("status", "error")),
                stdout=str(data.get("stdout", "")),
                stderr=str(data.get("stderr", "")),
                displays=list(data.get("displays", [])),
            )
            logger.info(
                "sandbox_exec_done",
                extra={"session_id": session_id, "status": result.status},
            )
            return result
        except httpx.TimeoutException:
            logger.warning("sandbox_exec_timeout", extra={"session_id": session_id})
            return ExecResult(status="timeout", stderr="실행 시간이 초과되었습니다.")
        except SandboxBusy:
            raise
        except httpx.HTTPError as e:
            logger.exception("sandbox_exec_failed", extra={"session_id": session_id})
            return ExecResult(status="error", stderr=f"샌드박스 호출 실패: {e}")
