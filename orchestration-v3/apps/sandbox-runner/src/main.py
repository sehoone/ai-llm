"""sandbox-runner 진입점 (ADR-0037 §3).

api(engine/sandbox 클라이언트)가 호출하는 내부 전용 HTTP 서비스. 세션(=대화 thread)별 격리
런타임에서 코드를 실행한다. 풀 매니저가 컨테이너 수를 동적으로 증감·제한한다(§5).
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Response
from fastapi.responses import JSONResponse

from src.config import settings
from src.executor import build_executor
from src.pool import ContainerPool, SandboxBusy
from src.schema import ExecRequest, ExecResponse

logging.basicConfig(level=settings.log_level)
logger = logging.getLogger(__name__)

_pool: ContainerPool | None = None


def get_pool() -> ContainerPool:
    if _pool is None:  # pragma: no cover — lifespan이 설정
        raise RuntimeError("pool not initialized")
    return _pool


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    global _pool
    executor = build_executor(settings)
    _pool = ContainerPool(executor, settings=settings)
    _pool.start()
    logger.info(
        "sandbox_runner_start",
        extra={"executor": settings.executor, "max_containers": settings.max_containers},
    )
    try:
        yield
    finally:
        await _pool.shutdown()
        _pool = None


app = FastAPI(title="sandbox-runner", lifespan=lifespan)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/sessions/{session_id}/exec", response_model=ExecResponse)
async def exec_code(session_id: str, body: ExecRequest) -> Response:
    try:
        result = await get_pool().exec(session_id, body.code, tenant=body.tenant)
    except SandboxBusy as e:
        # 포화·쿼터 → 503. 클라이언트(engine/sandbox)가 SandboxBusy로 변환해 degrade.
        return JSONResponse(status_code=503, content={"detail": str(e)})
    return JSONResponse(content=result.model_dump())


@app.delete("/v1/sessions/{session_id}")
async def destroy_session(session_id: str) -> dict[str, bool]:
    destroyed = await get_pool().destroy_session(session_id)
    return {"destroyed": destroyed}
