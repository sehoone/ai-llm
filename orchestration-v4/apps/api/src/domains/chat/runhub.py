"""chat 생성 런 허브 — 생성을 HTTP 연결에서 분리하는 인프로세스 레지스트리 (ADR-0044).

스레드(`thread_id = f"{session_id}:{rev}"`)당 활성 Run 1개. 생성 producer는 요청과 독립한
asyncio 태스크로 돌고, 최초 전송 연결은 Run 큐를 소비해 토큰을 live로 받는다. 연결이 끊겨도
(새로고침) producer는 계속 돌아 답변을 끝까지 영속한다 — **연결 끊김 ≠ 중단**. 끊긴 뒤의 복원은
프론트가 `getMessages`를 **폴링**해서 완료를 감지한다(라이브 재접속 없음 — 폴링 방식). 중단은
`cancel`로만.

순수 asyncio 원시만 쓴다(DB·engine·FastAPI 비의존). 단일 이벤트 루프·단일 인스턴스 가정.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable

logger = logging.getLogger(__name__)

# Run 종료 후 레지스트리 유지 시간(초) — 메모리 회수 유예.
_REAP_GRACE_SECONDS = 30


class Run:
    """한 번의 생성. producer가 publish한 프레임을 단일 소비자(최초 전송 연결)에게 넘긴다."""

    def __init__(self, thread_id: str) -> None:
        self.thread_id = thread_id
        self.queue: asyncio.Queue[str | None] = asyncio.Queue()
        self.done = asyncio.Event()
        self.task: asyncio.Task | None = None  # producer 태스크(hub가 주입)

    def publish(self, frame: str) -> None:
        """프레임을 큐에 넣는다(producer가 호출). 소비자가 없어도(연결 끊김) 쌓일 뿐 생성은 계속된다."""
        self.queue.put_nowait(frame)

    def finish(self) -> None:
        """생성 종료 — 소비자 스트림을 닫는 종료 센티넬(None). 중복 호출은 무해."""
        if not self.done.is_set():
            self.done.set()
            self.queue.put_nowait(None)

    async def stream(self) -> AsyncIterator[str]:
        """큐를 드레인해 프레임을 yield(최초 전송 연결 전용 단일 소비자).

        제너레이터가 취소(연결 끊김)돼도 producer(`self.task`)는 건드리지 않는다 — 소비만 중단.
        끊긴 뒤 들어온 프레임은 큐에 남지만 reap으로 회수된다(새로고침 복원은 폴링).
        """
        while True:
            frame = await self.queue.get()
            if frame is None:
                return
            yield frame


class RunHub:
    """thread_id → 활성 Run 레지스트리."""

    def __init__(self) -> None:
        self._runs: dict[str, Run] = {}

    def active(self, thread_id: str) -> Run | None:
        """아직 생성 중인 Run. 종료됐거나 없으면 None(중복 전송·cancel 판정)."""
        r = self._runs.get(thread_id)
        return r if r is not None and not r.done.is_set() else None

    def start(self, thread_id: str, producer: Callable[[Run], Awaitable[None]]) -> Run:
        """새 Run 등록 + producer 태스크 기동. 이미 활성이면 그대로 반환(중복 전송 가드)."""
        existing = self.active(thread_id)
        if existing is not None:
            return existing
        run = Run(thread_id)
        self._runs[thread_id] = run
        run.task = asyncio.create_task(self._drive(run, producer))
        return run

    def cancel(self, thread_id: str) -> bool:
        """활성 Run의 producer 태스크를 취소(→ astream까지 전파, 부분응답 aborted). 없으면 False."""
        run = self.active(thread_id)
        if run is None or run.task is None:
            return False
        run.task.cancel()
        return True

    async def _drive(self, run: Run, producer: Callable[[Run], Awaitable[None]]) -> None:
        """producer를 돌리고 종료 센티넬로 소비자를 닫는다. 프레임 발행은 producer가 직접 한다."""
        try:
            await producer(run)
        except asyncio.CancelledError:
            raise  # 사용자 cancel — producer가 부분응답을 이미 영속
        except Exception:
            logger.exception("chat_run_failed", extra={"thread_id": run.thread_id})
        finally:
            run.finish()
            asyncio.create_task(self._reap_later(run.thread_id))

    async def _reap_later(self, thread_id: str) -> None:
        await asyncio.sleep(_REAP_GRACE_SECONDS)
        r = self._runs.get(thread_id)
        if r is not None and r.done.is_set():
            self._runs.pop(thread_id, None)


# 프로세스 전역 허브(단일 인스턴스).
run_hub = RunHub()
