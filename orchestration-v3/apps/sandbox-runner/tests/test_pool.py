"""ContainerPool 오케스트레이션 단위 테스트 (ADR-0037 §5).

실행 백엔드는 페이크 Executor로 대체 — 재사용·상한·포화 degrade·대기자 깨우기를 검증한다.
"""

from __future__ import annotations

import asyncio

import pytest

from src.config import RunnerSettings
from src.executor import ExecHandle
from src.pool import ContainerPool, SandboxBusy
from src.schema import ExecResponse


class FakeExecutor:
    def __init__(self) -> None:
        self.spawned = 0
        self.destroyed = 0

    async def spawn(self) -> ExecHandle:
        self.spawned += 1
        return ExecHandle(id=f"h{self.spawned}")

    async def run(self, handle: ExecHandle, code: str, *, timeout_s: float) -> ExecResponse:
        return ExecResponse(status="ok", stdout=code)

    async def destroy(self, handle: ExecHandle) -> None:
        self.destroyed += 1


def _settings(**kw: object) -> RunnerSettings:
    base: dict[str, object] = {
        "max_containers": 2,
        "max_sessions_per_tenant": 0,
        "warm_target": 0,
        "idle_ttl_s": 1000.0,
        "sweep_interval_s": 1000.0,
        "queue_timeout_s": 0.2,
        "max_queue_depth": 4,
        "exec_timeout_s": 5.0,
    }
    base.update(kw)
    return RunnerSettings(**base)  # type: ignore[arg-type]


async def test_reuse_same_session_no_extra_spawn() -> None:
    ex = FakeExecutor()
    pool = ContainerPool(ex, settings=_settings())
    s1 = await pool.acquire("a")
    s2 = await pool.acquire("a")
    assert s1 is s2
    assert ex.spawned == 1


async def test_distinct_sessions_spawn_separately() -> None:
    ex = FakeExecutor()
    pool = ContainerPool(ex, settings=_settings())
    a = await pool.acquire("a")
    b = await pool.acquire("b")
    assert a is not b
    assert ex.spawned == 2


async def test_saturation_raises_busy() -> None:
    ex = FakeExecutor()
    pool = ContainerPool(ex, settings=_settings(max_containers=1, queue_timeout_s=0.1))
    await pool.acquire("a")
    with pytest.raises(SandboxBusy):
        await pool.acquire("b")


async def test_exec_roundtrip() -> None:
    pool = ContainerPool(FakeExecutor(), settings=_settings())
    resp = await pool.exec("a", "print(1)")
    assert resp.status == "ok"
    assert resp.stdout == "print(1)"


async def test_tenant_quota_rejects_new_session() -> None:
    ex = FakeExecutor()
    pool = ContainerPool(
        ex, settings=_settings(max_containers=10, max_sessions_per_tenant=1)
    )
    await pool.acquire("a", tenant="u1")
    # 같은 테넌트의 두 번째 세션 → 쿼터 초과 거절
    with pytest.raises(SandboxBusy):
        await pool.acquire("b", tenant="u1")
    # 다른 테넌트는 영향 없음
    assert await pool.acquire("c", tenant="u2") is not None
    # 같은 테넌트의 기존 세션 재사용은 쿼터와 무관
    assert (await pool.acquire("a", tenant="u1")) is not None


async def test_tenant_quota_frees_on_destroy() -> None:
    ex = FakeExecutor()
    pool = ContainerPool(
        ex, settings=_settings(max_containers=10, max_sessions_per_tenant=1)
    )
    await pool.acquire("a", tenant="u1")
    await pool.destroy_session("a")  # 테넌트 집계에서 제거
    assert await pool.acquire("b", tenant="u1") is not None  # 다시 1개 허용


async def test_destroy_session_wakes_waiter() -> None:
    ex = FakeExecutor()
    pool = ContainerPool(ex, settings=_settings(max_containers=1, queue_timeout_s=2.0))
    await pool.acquire("a")
    waiter = asyncio.create_task(pool.acquire("b"))
    await asyncio.sleep(0.05)  # b가 대기열에 들어가도록
    assert not waiter.done()
    await pool.destroy_session("a")  # 슬롯 반환 → 대기자 깨움
    s_b = await asyncio.wait_for(waiter, timeout=2.0)
    assert s_b is not None
