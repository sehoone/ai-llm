import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from prometheus_fastapi_instrumentator import Instrumentator
from sqlmodel import Session
from starlette.middleware.trustedhost import TrustedHostMiddleware

from src.core.config import settings
from src.core.db import check_connection, engine, ping
from src.core.errors import register_exception_handlers
from src.core.logging import configure_logging
from src.core.middleware import RequestLoggingMiddleware
from src.core.storage import check_storage
from src.domains.access.api import router as access_router
from src.domains.api_key.api import router as api_key_router
from src.domains.assistant.api import router as assistant_router
from src.domains.artifact.api import public_router as artifact_public_router
from src.domains.artifact.api import router as artifact_router
from src.domains.auth.api import router as auth_router
from src.domains.auth.service import ensure_seed_admin
from src.domains.chat.api import router as chat_router
from src.domains.chat.maintenance import chat_maintenance_scheduler
from src.domains.chat.service import start_checkpointer, stop_checkpointer
from src.domains.connector.api import router as connector_router
from src.domains.dashboard.api import router as dashboard_router
from src.domains.llm_resource.api import router as llm_resource_router
from src.domains.meeting.api import router as meeting_router
from src.domains.plugin.api import router as plugin_router
from src.domains.project.api import router as project_router
from src.domains.rag.api import router as rag_router
from src.domains.skill.api import router as skill_router
from src.domains.user.api import router as user_router
from src.domains.workflow.api import router as workflow_router
from src.domains.workflow.api import trigger_router as workflow_trigger_router
from src.domains.workflow.scheduler import workflow_scheduler
from src.engine.observability import shutdown as observability_shutdown

# 루트 로깅 설정 — console/json 포맷 + 요청 상관관계 contextvar 주입.
# 없으면 도메인·엔진 logger 출력이 사라진다(루트 핸들러 부재). uvicorn 로거와 공존.
configure_logging()

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 기동 시 DB 연결을 먼저 점검 — 끊겼으면 좌표·사유를 로깅하고 즉시 중단(요청 수신 전 fail-fast).
    check_connection()
    # 기동 시 seed 관리자 보장 (최초 로그인용 — SEED_ADMIN_PASSWORD 설정 시).
    with Session(engine) as session:
        ensure_seed_admin(session)
    # chat 체크포인터: postgres 모드면 AsyncPostgresSaver 풀을 열고 그래프를 교체(내구화).
    # memory 모드(기본)면 no-op. 풀 open 실패 시 기동 실패(내구성 상실을 숨기지 않음).
    await start_checkpointer()
    # 워크플로우 cron 스케줄러 기동 + 활성 스케줄 복원. 비활성/미설치면 no-op.
    workflow_scheduler.start()
    # chat 유지보수 스윕 — 만료 승인 정리. 비활성/미설치면 no-op.
    chat_maintenance_scheduler.start()
    # code interpreter 백엔드 가시화 + 전제 검증 (ADR-0036·0037 §8). enum이라 무효값은 이미 거부됨.
    logger.info(
        "sandbox_backend_selected",
        extra={
            "backend": settings.sandbox_backend.value,
            "hosted_fallback": settings.sandbox_hosted_fallback,
        },
    )
    if settings.sandbox_runner_may_be_used and not settings.sandbox_url:
        # runner가 쓰일 수 있는데(local 또는 폴백) 좌표가 없으면 실행 시점 실패 — 기동 시 경고.
        logger.warning("sandbox_runner_may_be_used_but_no_url")
    # 작업 큐 워커 — in-process면 asyncio 태스크로 기동(bare-metal·단일 인스턴스).
    # docker는 전용 job-worker 컨테이너를 쓰므로 off. 큐는 재시작 시 작업을 잃지 않는다.
    job_worker_stop = asyncio.Event()
    job_worker_task: asyncio.Task | None = None
    if settings.job_worker_in_process:
        from src.job_worker import run_loop

        job_worker_task = asyncio.create_task(run_loop(job_worker_stop))
    yield
    # 종료 시 워커 정지 + 스케줄러 정리 + 체크포인터 풀 닫기 + Langfuse flush.
    if job_worker_task is not None:
        job_worker_stop.set()
        await job_worker_task
    workflow_scheduler.shutdown()
    chat_maintenance_scheduler.shutdown()
    await stop_checkpointer()
    observability_shutdown()


app = FastAPI(title="orchestration-v3 api", version="0.1.0", lifespan=lifespan)

# 전역 예외 핸들러 — 모든 에러를 ApiResponse(success=False)로 정규화(프론트 unwrap 계약).
register_exception_handlers(app)

# 허용 Host 화이트리스트 — "*"가 아니면 Host 헤더를 검증(스푸핑 차단). 상용에서 좁힌다.
if settings.allowed_hosts_list != ["*"]:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts_list)

# 요청 상관관계 + 액세스 로그. 순수 ASGI 미들웨어로 엔드포인트와 컨텍스트를 공유한다.
app.add_middleware(RequestLoggingMiddleware)

# Prometheus 메트릭 — GET /metrics 노출(요청 수·지연·상태코드).
# 내부망 전용(nginx는 /api/·/health*만 프록시). prometheus가 api:8000을 직접 스크레이프.
Instrumentator().instrument(app).expose(app, endpoint="/metrics", include_in_schema=False)


# ── 헬스 ──
# liveness: 프로세스 생존만(의존성 미조회) — k8s/compose가 재시작 판단. /health는 하위호환 별칭.
# readiness: DB(필수)+스토리지(권장)까지 확인 — LB가 트래픽 투입/드레인 판단.
@app.get("/health")
@app.get("/health/live")
def health_live() -> dict[str, str]:
    return {"status": "ok", "env": settings.app_env}


@app.get("/health/ready")
def health_ready() -> JSONResponse:
    db_ok = ping()
    # 스토리지는 soft: 다운돼도 텍스트 챗은 동작하므로 readiness를 깨지 않고 상태만 보고한다.
    storage_ok = check_storage()
    ready = db_ok  # DB는 hard — 실패 시 503으로 트래픽 차단.
    body = {
        "status": "ok" if ready else "unavailable",
        "checks": {"db": "ok" if db_ok else "fail", "storage": "ok" if storage_ok else "fail"},
    }
    return JSONResponse(status_code=200 if ready else 503, content=body)


# ── 인증 (ID/PW 로그인 → HS256 JWT 발급) ──
app.include_router(auth_router, prefix="/api/v1/auth", tags=["auth"])

# ── 플랫폼 도메인 라우터 (V2 platform-server 포팅) ──
app.include_router(user_router, prefix="/api/v1/users", tags=["users"])
app.include_router(api_key_router, prefix="/api/v1/api-keys", tags=["api-keys"])
app.include_router(llm_resource_router, prefix="/api/v1/llm-resources", tags=["llm-resources"])

# dashboard: 관리자 운영 집계 (KPI·사용량 시계열·상태 분포·최근 활동) — 읽기 전용
app.include_router(dashboard_router, prefix="/api/v1/dashboard", tags=["dashboard"])

# access: 사용자 그룹·멤버십 (공용 접근 제어 primitive) — grant는 소비 도메인이 위임
app.include_router(access_router, prefix="/api/v1/groups", tags=["groups"])

# ── LLM 도메인 라우터 ──
# chat: 메시지 전송·승인(HITL) — SSE
app.include_router(chat_router, prefix="/api/v1/chat", tags=["chat"])

# project: 대화·지침·지식 작업공간 — chat 재사용 + rag 지식
app.include_router(project_router, prefix="/api/v1/projects", tags=["projects"])

# assistant: admin 저작 독립 챗 서비스 — 카탈로그(portal)·저작/grant(admin), 한정 이용
app.include_router(assistant_router, prefix="/api/v1/assistants", tags=["assistants"])

# skill: 재사용 지침 프리셋 — chat system prompt 합성
app.include_router(skill_router, prefix="/api/v1/skills", tags=["skills"])

# connector: 챗 도구를 사내 MCP 서버로 확장 — CRUD·도구 미리보기
app.include_router(connector_router, prefix="/api/v1/connectors", tags=["connectors"])

# plugin: 설치형 능력 번들 + 카테고리 마켓플레이스 — 저작(admin)·설치(portal)
app.include_router(plugin_router, prefix="/api/v1/plugins", tags=["plugins"])

# rag: 지식베이스 그룹·키·문서 + 검색
app.include_router(rag_router, prefix="/api/v1/rag", tags=["rag"])

# artifact: 스트리밍 산출물 + 버전관리 + 공개 링크
app.include_router(artifact_router, prefix="/api/v1/artifacts", tags=["artifacts"])
app.include_router(artifact_public_router, prefix="/api/v1/public/artifacts", tags=["artifacts-public"])

# meeting: 음성 회의록 — 업로드·전사(STT)·요약·화자매핑·발행 (V2 포팅)
app.include_router(meeting_router, prefix="/api/v1/meetings", tags=["meetings"])

# workflow: 노드 그래프 DAG — CRUD·node-types·실행(동기/SSE)·스케줄·웹훅·동적 엔드포인트
app.include_router(workflow_router, prefix="/api/v1/workflows", tags=["workflows"])
# 공개 트리거(미인증): 웹훅 POST /api/v1/webhooks/{token}, 동적 ANY /api/v1/run/{path}
app.include_router(workflow_trigger_router, prefix="/api/v1", tags=["workflows-trigger"])
