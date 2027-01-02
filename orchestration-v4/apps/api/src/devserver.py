"""Bare-metal 로컬 서버 기동 — postgres 체크포인터 포함 (ADR-0028·0042).

Windows의 psycopg 비동기 풀(postgres 체크포인터)은 기본 **ProactorEventLoop**에서 연결이 안 돼
`PoolTimeout`이 난다(Proactor는 psycopg가 요구하는 add_reader/writer 미지원). 그래서
**SelectorEventLoop**가 필요하다. 그런데 `uvicorn` CLI(`poe dev`)는 자체적으로 루프를 셋업(Windows는
Proactor)하므로 CLI로는 교체가 안 된다. 이 진입점은 **Selector 정책을 먼저 세팅하고 uvicorn을
`loop="none"`(자체 루프 셋업 안 함)으로 띄워** 우리 Selector 루프에서 돌게 한다.

핫리로드는 끈다 — 리로드 서브프로세스는 Selector 루프를 물려받지 못해 Windows에서 postgres
체크포인터가 다시 깨진다. 리로드가 필요하면 `poe dev`(Proactor) + `CHAT_CHECKPOINTER=memory`를 쓴다.

운영은 Docker(Linux)라 무관 — 이 진입점은 **로컬 개발 전용**. env는 `poe dev-pg`가 ENV_FILE로 주입한다.
"""

from __future__ import annotations

import asyncio
import sys

import uvicorn


def main() -> None:
    if sys.platform == "win32":
        # psycopg async는 Selector 루프 필요. uvicorn이 자체 루프를 만들지 않도록 loop="none".
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
        loop = "none"
    else:
        loop = "auto"
    config = uvicorn.Config("src.main:app", host="0.0.0.0", port=8000, loop=loop)
    asyncio.run(uvicorn.Server(config).serve())


if __name__ == "__main__":
    main()
