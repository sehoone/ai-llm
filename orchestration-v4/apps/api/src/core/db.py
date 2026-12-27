"""DB 엔진·세션. schema: llmonl (V2 계승)."""

import logging
from collections.abc import Generator

from sqlalchemy import event, text
from sqlalchemy.orm import Session as SASession
from sqlmodel import Session, create_engine

from src.core.config import settings
from src.core.tenant import current_tenant_id_optional

logger = logging.getLogger(__name__)

# ── 테넌트 쓰기 스탬프 (ADR-0037 §A4 중앙 강제) ──────────────────────────────
# flush 직전, 신규 객체 중 tenant_id가 비어 있고 요청 테넌트 컨텍스트가 있으면 자동 스탬프한다.
# 한 곳에서 전 테이블을 커버(리포마다 _stamp 호출 불필요). 컨텍스트가 없으면(워커·기동·공개
# 라우트) 건드리지 않아 nullable로 남는다(크래시 방지 — §Consequences 워커 공백).
# audit_log는 tenant_id를 스스로 관리(플랫폼 이벤트는 의도적 NULL)하므로 제외.
_NO_AUTOSTAMP_TABLES = {"audit_log"}


@event.listens_for(SASession, "before_flush")
def _stamp_tenant_id(session: SASession, flush_context: object, instances: object) -> None:
    tid = current_tenant_id_optional()
    if tid is None:
        return
    for obj in session.new:
        table = getattr(obj, "__tablename__", None)
        if table in _NO_AUTOSTAMP_TABLES:
            continue
        if hasattr(obj, "tenant_id") and getattr(obj, "tenant_id", None) is None:
            obj.tenant_id = tid

# search_path를 llmonl로 고정 (orchestrator 테이블과 동일 스키마 공유)
# connect_timeout: DB가 응답 없을 때 무한 대기(기동 hang) 대신 빠르게 실패하도록 상한.
engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    pool_recycle=1800,
    connect_args={"options": "-csearch_path=llmonl,public", "connect_timeout": 10},
)


def _masked_url() -> str:
    """비밀번호를 가린 연결 좌표 — 로그용."""
    return (
        f"postgresql://{settings.postgres_user}:***"
        f"@{settings.postgres_host}:{settings.postgres_port}/{settings.postgres_db}"
    )


def check_connection() -> None:
    """기동 시 DB 연결을 1회 점검. 실패하면 좌표·사유를 로깅하고 예외를 올린다(fail-fast)."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:
        logger.error("DB 연결 실패: %s — %s: %s", _masked_url(), type(exc).__name__, exc)
        raise
    logger.info("DB 연결 성공: %s", _masked_url())


def ping() -> bool:
    """readiness 프로브용 조용한 연결 점검. 성공 로깅 없음(프로브 노이즈 방지)."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:
        logger.warning("db_ping_failed %s: %s", type(exc).__name__, exc)
        return False


def get_session() -> Generator[Session, None, None]:
    with Session(engine) as session:
        yield session
