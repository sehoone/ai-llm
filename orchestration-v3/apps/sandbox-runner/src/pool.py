"""컨테이너 풀 매니저 (ADR-0037 §5).

세션(=대화 thread)↔실행 런타임 매핑을 관리한다. 컨테이너 수는 수요 이벤트(`acquire`)에 반응하는
on-demand 방식으로 증감한다:
  - 증가: 재사용 → warm pool에서 꺼냄 → 신규 spawn → 대기(FIFO 큐).
  - 감소: `evict_loop`가 idle_ttl 초과 유휴 세션만 파기(실행 중 세션은 비축출).
  - 상한 K(`max_containers`): active + warm + provisioning ≤ K. 무한 증식 방지.

세션 간 실행은 병렬, 세션 내 실행은 `Session.lock`으로 직렬(커널은 한 셀씩).
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections import deque

from src.executor import ExecHandle, Executor
from src.schema import ExecResponse

logger = logging.getLogger(__name__)


class SandboxBusy(Exception):
    """풀/큐 포화로 슬롯을 내주지 못함 → runner가 503으로 응답(클라이언트 degrade)."""


class Session:
    """활성 세션 하나 = 실행 런타임 핸들 + 직렬화 락 + 유휴 타이머 + 소유 테넌트."""

    __slots__ = ("handle", "lock", "last_used", "tenant")

    def __init__(self, handle: ExecHandle, tenant: str | None = None) -> None:
        self.handle = handle
        self.lock = asyncio.Lock()
        self.last_used = time.monotonic()
        self.tenant = tenant  # per-tenant 쿼터 집계·정리용 (ADR-0037 §4)

    def touch(self) -> None:
        self.last_used = time.monotonic()


class ContainerPool:
    def __init__(self, executor: Executor, *, settings: object) -> None:
        from src.config import RunnerSettings

        assert isinstance(settings, RunnerSettings)
        self._ex = executor
        self._cfg = settings
        self._active: dict[str, Session] = {}
        self._warm: list[ExecHandle] = []
        self._waiters: deque[tuple[str, str | None, asyncio.Future[Session]]] = deque()
        self._provisioning = 0
        self._tenant_sessions: dict[str, set[str]] = {}  # tenant → 활성 session_id (쿼터)
        self._lock = asyncio.Lock()
        self._sweep_task: asyncio.Task[None] | None = None

    # ── 라이프사이클 ──
    def start(self) -> None:
        if self._sweep_task is None:
            self._sweep_task = asyncio.create_task(self._evict_loop())

    async def shutdown(self) -> None:
        if self._sweep_task:
            self._sweep_task.cancel()
        async with self._lock:
            sessions = list(self._active.values())
            handles = list(self._warm)
            self._active.clear()
            self._warm.clear()
            self._tenant_sessions.clear()
        for s in sessions:
            await self._ex.destroy(s.handle)
        for h in handles:
            await self._ex.destroy(h)

    def _total_locked(self) -> int:
        return len(self._active) + len(self._warm) + self._provisioning

    def _bind(self, session_id: str, handle: ExecHandle, tenant: str | None) -> Session:
        """새 세션을 active에 등록하고 테넌트 집계에 반영 (lock 보유 중 호출)."""
        s = Session(handle, tenant)
        self._active[session_id] = s
        if tenant:
            self._tenant_sessions.setdefault(tenant, set()).add(session_id)
        return s

    def _unbind(self, session_id: str, s: Session) -> None:
        """세션을 테넌트 집계에서 제거 (lock 보유 중 호출). active 제거는 호출부 책임."""
        if s.tenant:
            ids = self._tenant_sessions.get(s.tenant)
            if ids is not None:
                ids.discard(session_id)
                if not ids:
                    self._tenant_sessions.pop(s.tenant, None)

    def _tenant_over_quota(self, tenant: str | None) -> bool:
        limit = self._cfg.max_sessions_per_tenant
        if not tenant or limit <= 0:  # 0 = 무제한
            return False
        return len(self._tenant_sessions.get(tenant, ())) >= limit

    # ── 획득: "컨테이너가 늘어나는" 결정 지점 ──
    async def acquire(self, session_id: str, tenant: str | None = None) -> Session:
        async with self._lock:
            # 1) 이미 이 대화의 세션 → 재사용(늘리지 않음, 쿼터 무관).
            s = self._active.get(session_id)
            if s is not None:
                s.touch()
                return s
            # per-tenant 쿼터(ADR-0037 §4) — 신규 세션에만 적용. 초과면 busy degrade.
            if self._tenant_over_quota(tenant):
                raise SandboxBusy("tenant_quota")
            # 2) warm pool 예비 → 즉시 바인딩(콜드스타트 0) + 백그라운드 리필.
            if self._warm:
                handle = self._warm.pop()
                s = self._bind(session_id, handle, tenant)
                self._schedule_refill()
                return s
            # 3) 상한 여유 → 신규 spawn 예약(슬롯 선점 후 lock 밖에서 spawn).
            if self._total_locked() < self._cfg.max_containers:
                self._provisioning += 1
                reserve = True
            else:
                reserve = False
        if reserve:
            try:
                handle = await self._ex.spawn()
            finally:
                async with self._lock:
                    self._provisioning -= 1
            async with self._lock:
                return self._bind(session_id, handle, tenant)
        # 4) 포화 → FIFO 대기 or 즉시 거절(backpressure).
        return await self._wait_for_slot(session_id, tenant)

    async def _wait_for_slot(self, session_id: str, tenant: str | None) -> Session:
        async with self._lock:
            if len(self._waiters) >= self._cfg.max_queue_depth:
                raise SandboxBusy("queue_full")
            fut: asyncio.Future[Session] = asyncio.get_running_loop().create_future()
            self._waiters.append((session_id, tenant, fut))
        try:
            return await asyncio.wait_for(fut, timeout=self._cfg.queue_timeout_s)
        except asyncio.TimeoutError as e:
            async with self._lock:
                self._waiters = deque(
                    (sid, t, f) for sid, t, f in self._waiters if f is not fut
                )
            raise SandboxBusy("wait_timeout") from e

    # ── 실행 ──
    async def exec(self, session_id: str, code: str, tenant: str | None = None) -> ExecResponse:
        s = await self.acquire(session_id, tenant)
        async with s.lock:  # 세션 내 직렬화(커널은 한 셀씩)
            s.touch()
            resp = await self._ex.run(s.handle, code, timeout_s=self._cfg.exec_timeout_s)
            s.touch()
            return resp

    async def destroy_session(self, session_id: str) -> bool:
        async with self._lock:
            s = self._active.pop(session_id, None)
            if s is not None:
                self._unbind(session_id, s)
        if s is None:
            return False
        await self._ex.destroy(s.handle)
        await self._wake_waiters()
        return True

    # ── 축출(scale-down) ──
    async def _evict_loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(self._cfg.sweep_interval_s)
                await self._evict_idle()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 — 스윕은 죽지 않아야 한다
                logger.exception("sandbox_evict_sweep_failed")

    async def _evict_idle(self) -> None:
        now = time.monotonic()
        async with self._lock:
            expired = [
                sid
                for sid, s in self._active.items()
                if now - s.last_used > self._cfg.idle_ttl_s and not s.lock.locked()
            ]
            victims = []
            for sid in expired:
                s = self._active.pop(sid)
                self._unbind(sid, s)
                victims.append(s)
        for s in victims:
            logger.info("sandbox_session_evicted", extra={"idle_s": now - s.last_used})
            await self._ex.destroy(s.handle)
        if victims:
            await self._wake_waiters()

    # ── warm pool 리필(scale-up 보조) ──
    def _schedule_refill(self) -> None:
        asyncio.create_task(self._refill_warm())

    async def _refill_warm(self) -> None:
        while True:
            async with self._lock:
                if (
                    len(self._warm) >= self._cfg.warm_target
                    or self._total_locked() >= self._cfg.max_containers
                ):
                    return
                self._provisioning += 1
            try:
                handle = await self._ex.spawn()
            except Exception:  # noqa: BLE001 — 리필 실패는 치명적이지 않음
                logger.exception("sandbox_warm_refill_failed")
                async with self._lock:
                    self._provisioning -= 1
                return
            async with self._lock:
                self._provisioning -= 1
                self._warm.append(handle)

    # ── 대기자 깨우기(슬롯이 비면) ──
    async def _wake_waiters(self) -> None:
        while True:
            async with self._lock:
                if not self._waiters:
                    return
                if self._total_locked() >= self._cfg.max_containers:
                    return
                sid, tenant, fut = self._waiters.popleft()
                if fut.done():  # 이미 타임아웃 취소됨
                    continue
                self._provisioning += 1
            try:
                handle = await self._ex.spawn()
            except Exception:  # noqa: BLE001
                logger.exception("sandbox_wake_spawn_failed")
                async with self._lock:
                    self._provisioning -= 1
                if not fut.done():
                    fut.set_exception(SandboxBusy("spawn_failed"))
                continue
            async with self._lock:
                self._provisioning -= 1
                s = self._bind(sid, handle, tenant)
            if not fut.done():
                fut.set_result(s)
