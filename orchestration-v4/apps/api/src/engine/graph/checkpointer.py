"""LangGraph 체크포인터 팩토리 (ADR-0008 §2 / ADR-0028).

- 기본은 `InMemorySaver`(인프로세스) — 단일 인스턴스·테스트·로컬.
- `postgres` 모드는 `AsyncPostgresSaver`로 `llmonl` 스키마에 영속 → 재시작·다중 인스턴스에서
  HITL 승인·되묻기·중단 세션 재개가 내구적이다.

engine 규칙(ADR-0005): FastAPI·domains 비의존. DB 좌표(conninfo)는 **도메인이 값으로 주입**한다.
postgres 풀은 이벤트 루프·비동기 open이 필요해 **import 시점이 아니라 lifespan에서** 열어야 하므로
전용 async 팩토리(`open_postgres_checkpointer`)로 분리한다.
"""

from __future__ import annotations

from typing import Any

from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.memory import InMemorySaver


def build_checkpointer() -> BaseCheckpointSaver:
    """동기 InMemory 체크포인터. import 시점 그래프 조립용 — 설정과 무관하게 항상 메모리.

    postgres 모드는 `open_postgres_checkpointer`로 lifespan에서 별도 조립해 그래프를 교체한다.
    """
    return InMemorySaver()


# 런타임(aput/aget/alist/adelete)이 쓰는 체크포인트 테이블 — init.sql로 선재(setup() 미호출).
_REQUIRED_TABLES = ("checkpoints", "checkpoint_blobs", "checkpoint_writes")


async def _assert_checkpoint_tables(pool: Any) -> None:
    """체크포인트 3-테이블이 `llmonl`에 선재하는지 확인 (ADR-0042 §B).

    `setup()` 미호출(ADR-0028)이라 테이블 부재는 **첫 체크포인트 쓰기(첫 채팅)에서야** 드러난다.
    읽기 전용 `to_regclass` probe로 **기동 단계에서** 실패시켜(조용한 폴백 금지)
    init.sql 미적용을 즉시 노출한다.
    """
    async with pool.connection() as conn:
        for t in _REQUIRED_TABLES:
            cur = await conn.execute("SELECT to_regclass(%s) AS reg", (f"llmonl.{t}",))
            row = await cur.fetchone()
            if not row or row.get("reg") is None:
                raise RuntimeError(
                    f"checkpoint table missing: llmonl.{t} — "
                    "deploy/postgres/init.sql 미적용(ADR-0028/0042). DB 스키마를 확인하라."
                )


async def open_postgres_checkpointer(
    conninfo: str, *, pool_min: int = 1, pool_max: int = 10
) -> tuple[BaseCheckpointSaver, Any]:
    """AsyncPostgresSaver + 전용 psycopg 풀을 연다.

    반환: `(saver, pool)` — pool은 shutdown 시 `await pool.close()` 용. conninfo는 도메인이 주입
    (psycopg DSN — SQLAlchemy URL 아님). `pool_min`/`pool_max`는 동시 스트리밍 부하 대응(§D).

    ⚠️ **DDL은 `deploy/postgres/init.sql`로만 관리**한다 — `saver.setup()` 미호출.
    런타임 DDL을 없애 다중 인스턴스 기동 경쟁(동시 DDL)을 원천 제거.
    3-테이블(`checkpoints`·`checkpoint_blobs`·`checkpoint_writes`)이 `llmonl`에 선재해야 한다.
    기동 시 `_assert_checkpoint_tables`가 확인(부재 시 기동 실패). 업그레이드 시 init.sql 동기화
    (런북 `docs/runbooks/checkpointer-upgrade.md`).
    """
    from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
    from psycopg.rows import dict_row
    from psycopg_pool import AsyncConnectionPool

    pool = AsyncConnectionPool(
        conninfo,
        open=False,
        min_size=pool_min,
        max_size=pool_max,
        kwargs={
            "autocommit": True,          # AsyncPostgresSaver 요구
            "row_factory": dict_row,     # AsyncPostgresSaver 요구
            "prepare_threshold": 0,      # 풀러 환경 prepared-statement 충돌 방지
            "options": "-csearch_path=llmonl,public",  # core/db와 동일 — llmonl의 테이블을 사용
        },
    )
    await pool.open()
    await _assert_checkpoint_tables(pool)  # init.sql 선재 검증 — 부재 시 기동 실패(ADR-0042 §B)
    saver = AsyncPostgresSaver(pool)  # setup() 미호출 — 테이블은 init.sql이 준비
    return saver, pool
