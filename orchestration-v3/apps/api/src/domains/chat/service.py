"""chat 도메인 서비스 — 그래프 구동 + 승인(HITL) 조율 (ADR-0008).

도메인 책임(ADR-0005): HTTP 경계·영속·인가. AI 연산·정책은 engine에 위임한다.
- interrupt(승인 필요) → SSE `approval_required`로 변환 + `chat_approval` 영속.
- 사용자 승인 POST → 소유자·PENDING·만료 검증 후 `Command(resume=…)`로 재개.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import uuid
from collections.abc import AsyncIterator, Iterator
from dataclasses import replace
from datetime import datetime
from typing import Any

from fastapi import HTTPException
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langgraph.types import Command
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from src.core.config import CodeInterpreterMode, settings
from src.core.db import engine
from src.core.storage import get_storage
from src.domains.artifact.repository import ArtifactRepository
from src.domains.assistant.model import Assistant
from src.domains.assistant.service import AssistantService
from src.domains.auth.dependencies import assert_owner_or_admin
from src.domains.chat.model import ApprovalStatus, ChatSession
from src.domains.chat.repository import ChatRepository
from src.domains.chat.schema import (
    ALL_SUPPORTED_TYPES,
    MAX_FILE_SIZE,
    SUPPORTED_IMAGE_TYPES,
    SUPPORTED_TEXT_TYPES,
    ApprovalDecision,
    AttachmentMeta,
    ChatHistoryItem,
    ChatHistoryListResponse,
    FileAttachment,
)
from src.domains.connector.repository import ConnectorRepository
from src.domains.llm_resource.model import LlmResource
from src.domains.llm_resource.repository import LlmResourceRepository
from src.domains.plugin.service import PluginService
from src.domains.project.model import Project
from src.domains.project.repository import ProjectRepository
from src.domains.rag.service import RagService
from src.domains.skill.service import SkillService
from src.domains.user.model import User, UserRole
from src.engine import memory
from src.engine.agent.mcp import McpServer, load_mcp_specs
from src.engine.agent.policy import ApprovalPolicy
from src.engine.agent.registry import RiskTier, ToolRegistry, ToolSpec
from src.engine.agent.tools import ASK_USER_TOOL, default_registry, interrupt_tool_schemas
from src.engine.artifact import ArtifactStreamParser, EventType
from src.engine.extraction import ExtractResult, extract_text
from src.engine.graph.chat_graph import build_chat_graph
from src.engine.graph.checkpointer import build_checkpointer, open_postgres_checkpointer
from src.engine.graph.fake_model import FakeToolCallingModel
from src.engine.llm import build_model_for, generate_title
from src.engine.llm.config import LlmConfig
from src.engine.observability import TraceContext, build_run_config
from src.engine.prompts import load_system_prompt
from src.engine.sandbox import (
    CODE_INTERPRETER_TOOL,
    SandboxClient,
    SandboxConfig,
    build_code_interpreter_tool,
)

logger = logging.getLogger(__name__)


# LLM 선택은 전적으로 `llm_resource` 테이블에서 온다(env 미참조). 활성 chat 리소스가 하나도
# 없을 때만 외부 호출 없는 결정적 데모 모델로 폴백(로컬·CI·HITL 테스트 불변).
_default_model = FakeToolCallingModel()
# per-request 모델 캐시. 키 = (LlmConfig, 바인드된 external 도구 이름 튜플). LlmConfig는 frozen →
# 해시 가능. 커넥터·플러그인 도구 집합이 다르면 다른 bind 모델이 필요하므로 도구 이름을 키에 포함한다.
_model_cache: dict[tuple[LlmConfig, tuple[str, ...]], Any] = {}


def _model_for_config(cfg: LlmConfig, extra_schemas: list[dict[str, Any]]) -> Any:
    names = tuple(sorted(s["function"]["name"] for s in extra_schemas))
    key = (cfg, names)
    m = _model_cache.get(key)
    if m is None:
        # 되묻기: ask_user. + 커넥터·플러그인 external 도구 스키마(wiring).
        tools = [*interrupt_tool_schemas(), *extra_schemas]
        m = build_model_for(cfg, tools=tools)
        _model_cache[key] = m
    return m


def _resolve_model(config: Any) -> Any:
    """config.configurable에 주입된 LlmConfig가 있으면 그 모델, 없으면 기본 모델.

    도메인이 `llm_resource_id`를 해석해 LlmConfig를, `tool_registry`로 요청별 도구(커넥터·플러그인)를
    주입한다(engine은 DB 미조회 — ADR-0005). 레지스트리의 external 도구를 실모델에 bind해 모델이
    실제로 호출하게 한다.
    """
    configurable = (config or {}).get("configurable", {})
    cfg = configurable.get("llm_config")
    if cfg is not None:
        reg = configurable.get("tool_registry")
        extra = reg.bind_schemas() if reg is not None else []
        try:
            return _model_for_config(cfg, extra)
        except Exception:
            logger.exception("per_request_model_build_failed_falling_back_to_default")
    return _default_model


def _config_from_resource(r: LlmResource) -> LlmConfig:
    """llm_resource 행 → LlmConfig (azure는 deployment_name을 model로)."""
    model = r.deployment_name if r.provider == "azure" else (r.model_name or r.name)
    return LlmConfig(
        provider=r.provider,
        model=model or r.name,
        api_key=r.api_key or None,
        api_base=r.api_base or None,
        api_version=r.api_version or None,
        temperature=settings.llm_temperature,
        max_tokens=settings.llm_max_tokens or None,
    )


# ── engine 조립 (프로세스 단일) ──
# model은 리졸버 — 요청별 주입된 LlmConfig를 해석.
# 체크포인터: import 시점은 **항상 InMemory**(ADR-0028) — postgres 풀은 이벤트 루프가 필요해
# lifespan(start_checkpointer)에서 열어 그래프를 교체한다. _run은 호출 시 모듈 전역 _graph를 읽는다.
_registry = default_registry()
_policy = ApprovalPolicy(_registry)
# 활성 체크포인터 핸들(스레드 정리용). lifespan에서 postgres로 교체될 수 있다.
_checkpointer: Any = build_checkpointer()
_graph = build_chat_graph(
    model=_resolve_model,
    registry=_registry,
    policy=_policy,
    checkpointer=_checkpointer,
)
# postgres 체크포인터 풀 핸들(lifespan 관리). memory 모드면 None 유지.
_pg_pool: Any = None


async def cleanup_session_threads(session_id: int, thread_rev: int) -> None:
    """세션 삭제 시 해당 세션의 LangGraph 체크포인트 thread를 제거.

    thread_id = f"{id}:{rev}" (재생성 포크). rev 0..thread_rev를 모두 정리한다.
    best-effort(실패해도 삭제를 막지 않음) — 남은 고아는 주기 스윕(후속)이 회수.
    """
    fn = getattr(_checkpointer, "adelete_thread", None)
    if fn is None:
        return
    for rev in range(thread_rev + 1):
        try:
            await fn(f"{session_id}:{rev}")
        except Exception:
            logger.exception(
                "checkpoint_thread_delete_failed", extra={"thread": f"{session_id}:{rev}"}
            )


def _pg_conninfo() -> str:
    """psycopg DSN (SQLAlchemy URL 아님). 네트워크 좌표는 settings(=env, compose override)에서 온다."""
    s = settings
    return (
        f"postgresql://{s.postgres_user}:{s.postgres_password}"
        f"@{s.postgres_host}:{s.postgres_port}/{s.postgres_db}"
    )


async def start_checkpointer() -> None:
    """lifespan startup: postgres 모드면 AsyncPostgresSaver로 _graph를 교체한다.

    풀 open/`setup()` 실패는 **그대로 전파**해 기동을 실패시킨다(조용한 memory 폴백 금지 —
    운영에서 내구성 상실을 숨기지 않도록). memory 모드면 no-op.
    """
    global _graph, _pg_pool, _checkpointer
    if settings.chat_checkpointer != "postgres":
        return
    saver, pool = await open_postgres_checkpointer(_pg_conninfo())
    _pg_pool = pool
    _checkpointer = saver  # 스레드 정리(cleanup_session_threads)가 활성 saver를 쓴다
    _graph = build_chat_graph(
        model=_resolve_model, registry=_registry, policy=_policy, checkpointer=saver
    )
    logger.info("chat_checkpointer_postgres_ready")


async def stop_checkpointer() -> None:
    """lifespan shutdown: postgres 풀을 닫는다. memory 모드면 no-op."""
    global _pg_pool
    if _pg_pool is not None:
        await _pg_pool.close()
        _pg_pool = None


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _chunk_text(chunk: Any) -> str:
    """`stream_mode="messages"` 조각에서 assistant 토큰 텍스트를 뽑는다.

    chunk은 `(message_chunk, metadata)`. AIMessage(청크)만 대상으로 하고, content가 블록 리스트인
    provider도 text만 모은다.
    """
    try:
        msg_chunk, _meta = chunk
    except (TypeError, ValueError):
        return ""
    if not isinstance(msg_chunk, AIMessage):
        return ""
    content = msg_chunk.content
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for p in content:
            if isinstance(p, str):
                parts.append(p)
            elif isinstance(p, dict) and p.get("type") == "text":
                parts.append(str(p.get("text", "")))
        return "".join(parts)
    return ""


def _chunk_code_calls(chunk: Any) -> list[dict[str, str]]:
    """messages 조각에서 호스티드 code interpreter 실행 블록을 뽑는다 (ADR-0036 2단계).

    azure Responses API는 code_interpreter 실행을 AIMessage content의
    `{"type": "code_interpreter_call", "id", "code", "status", ...}` 블록으로 싣는다(실측 확인).
    실행 **결과**는 이 블록이 아니라 후속 text 블록으로 흐르므로 여기선 **실행된 코드**만 노출한다.
    """
    try:
        msg_chunk, _meta = chunk
    except (TypeError, ValueError):
        return []
    if not isinstance(msg_chunk, AIMessage) or not isinstance(msg_chunk.content, list):
        return []
    calls: list[dict[str, str]] = []
    for p in msg_chunk.content:
        if isinstance(p, dict) and p.get("type") == "code_interpreter_call":
            calls.append(
                {
                    "id": str(p.get("id") or ""),
                    "code": str(p.get("code") or ""),
                    "status": str(p.get("status") or ""),
                }
            )
    return calls


def _auto_approve_for(role: UserRole) -> frozenset[str]:
    """역할 기반 CONFIRM 면제 목록. 현재는 없음(모두 승인 요구) — 정책 확장 지점."""
    return frozenset()


def _render_extracted(filename: str, res: ExtractResult) -> str:
    """추출 결과를 프롬프트 텍스트 블록으로 렌더."""
    header = f"\n\n--- {filename} ---\n"
    footer = f"\n--- end of {filename} ---"
    if res.status in ("ok", "truncated"):
        body = res.text
        if res.status == "truncated":
            body += "\n\n…(내용이 길어 일부만 포함됨)"
        return f"{header}{body}{footer}"
    # empty / unsupported — 모델에 상황을 명시
    note = res.note or "내용을 추출할 수 없음"
    return f"{header}[{filename}: {note}]{footer}"


def _build_graph_content(text: str, files: list[FileAttachment] | None) -> Any:
    """파일이 있으면 멀티모달 블록 리스트, 없으면 텍스트.

    이미지는 비전 블록, 단순 텍스트는 인라인 디코드, 문서(PDF·Office)는 engine 추출.
    """
    if not files:
        return text
    parts: list[dict[str, Any]] = [{"type": "text", "text": text}]
    for f in files:
        if f.content_type in SUPPORTED_IMAGE_TYPES:
            parts.append(
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{f.content_type};base64,{f.data}"},
                }
            )
        elif f.content_type in SUPPORTED_TEXT_TYPES:
            try:
                decoded = base64.b64decode(f.data).decode("utf-8", errors="replace")
            except Exception:
                decoded = ""
            parts.append(
                {
                    "type": "text",
                    "text": f"\n\n--- {f.filename} ---\n{decoded}\n--- end of {f.filename} ---",
                }
            )
        else:  # PDF·Office 등 문서 → engine 본문 추출
            try:
                raw = base64.b64decode(f.data)
                res = extract_text(
                    raw, f.content_type, f.filename, max_chars=settings.max_extract_chars
                )
            except Exception:
                logger.exception("attachment_extract_failed", extra={"filename": f.filename})
                res = ExtractResult(text="", status="unsupported", note="본문 추출 실패")
            parts.append({"type": "text", "text": _render_extracted(f.filename, res)})
    return parts


class ChatService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = ChatRepository(session)
        # 샌드박스 code interpreter가 생성한 rich output(플롯 등) 싱크 (ADR-0037 §6).
        # 도구 핸들러(engine)가 채우고, _run이 드레인해 MinIO·아티팩트로 영속한다. 요청당 1 인스턴스.
        self._code_displays: list[dict[str, Any]] = []

    # ── 세션/메시지 조회 ──
    def create_session(
        self,
        user: User,
        title: str | None,
        project_id: str | None = None,
        assistant_id: str | None = None,
    ) -> ChatSession:
        # 세션은 project / assistant 중 하나에만 바인딩된다(상호 배타 — ADR-0033 §5).
        if project_id and assistant_id:
            raise HTTPException(
                status_code=400, detail="project_id와 assistant_id는 함께 지정할 수 없습니다."
            )
        # 자유(비한정) 일반 대화는 없다 (ADR-0033 §7). 바인딩 없는 세션 생성을 거부해 "한정 이용"을
        # 서버에서 강제한다 — 접근 가능한 어시스턴트가 없는 사용자는 일반 대화를 시작할 수 없다.
        # (프로젝트는 본인 소유 작업공간이라 project_id 경로로 계속 사용 가능 — ADR-0021.)
        if not project_id and not assistant_id:
            raise HTTPException(
                status_code=403,
                detail="일반 대화는 어시스턴트를 선택해야 합니다. 접근 권한이 없으면 관리자에게 문의하세요.",
            )
        # 어시스턴트 세션은 발행됨 ∧ grant 매칭을 생성 시 강제(IDOR 방지 — ADR-0034).
        if assistant_id:
            AssistantService(self.session).assert_accessible(assistant_id, user)
        return self.repo.create_session(
            user.id, title or "New chat", project_id=project_id, assistant_id=assistant_id
        )

    def list_sessions(self, user: User) -> list[ChatSession]:
        return self.repo.list_sessions(user.id)

    def rename_session(self, session_id: int, user: User, title: str) -> ChatSession:
        s = self.get_session_owned(session_id, user)
        return self.repo.rename_session(s, title)

    async def delete_session(self, session_id: int, user: User) -> None:
        s = self.get_session_owned(session_id, user)
        thread_rev = s.thread_rev  # 체크포인트 정리용 — 삭제 전에 포착
        storage = get_storage()
        for att in self.repo.list_session_attachments(s.id):
            try:
                storage.delete(att.storage_path)  # 오브젝트 정리 (메타는 repo가 삭제)
            except Exception:
                logger.exception("attachment_delete_failed", extra={"key": att.storage_path})
        self.repo.delete_session(s)
        # LangGraph 체크포인트 thread 정리 — DB/스토리지 정리 후, best-effort.
        await cleanup_session_threads(session_id, thread_rev)

    def get_session_owned(self, session_id: int, user: User) -> ChatSession:
        s = self.repo.get_session(session_id)
        if s is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
        assert_owner_or_admin(s.user_id, user, detail="Not your chat session")
        return s

    def messages(self, session_id: int, user: User) -> list:
        self.get_session_owned(session_id, user)
        return self.repo.list_messages(session_id)

    def attachments_for(self, message_ids: list[int]) -> dict:
        """메시지 id별 첨부 메타 (배치 조회)."""
        return self.repo.attachments_by_message_ids(message_ids)

    # ── 대화 이력(관리자 뷰) ──
    def all_history(self, limit: int, offset: int, search: str = "") -> ChatHistoryListResponse:
        """전체 사용자 대화 이력(질문·답변 페어) 페이지. 관리자 전용(인가는 라우터 require_admin)."""
        rows = self.repo.list_history(limit, offset, search)
        total = self.repo.count_history(search)
        att_map = self.repo.attachments_by_message_ids([r.id for r in rows])
        items = [self._to_history_item(r, att_map.get(r.id)) for r in rows]
        return ChatHistoryListResponse(items=items, total=total)

    def history_detail(self, message_id: int) -> ChatHistoryItem:
        """대화 이력 한 건 상세. 관리자 전용(인가는 라우터 require_admin)."""
        row = self.repo.get_history_row(message_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Chat history not found")
        att_map = self.repo.attachments_by_message_ids([row.id])
        return self._to_history_item(row, att_map.get(row.id))

    @staticmethod
    def _to_history_item(row: Any, attachments: list | None) -> ChatHistoryItem:
        return ChatHistoryItem(
            id=row.id,
            session_id=row.session_id,
            user_email=row.user_email,
            question=row.question,
            answer=row.answer or "",
            created_at=row.created_at,
            session_name=row.session_name,
            attachments=[AttachmentMeta.from_model(a) for a in (attachments or [])],
        )

    def download_attachment(
        self, user: User, attachment_id: int
    ) -> tuple[Iterator[bytes], str, str]:
        """다운로드용 (바이트 스트림, filename, content_type). 소유자 또는 관리자만.

        MinIO 9000은 내부망이므로 백엔드가 객체를 스트리밍 프록시한다(ADR-0017 §4).
        """
        att = self.repo.get_attachment(attachment_id)
        if att is None:
            raise HTTPException(status_code=404, detail="Attachment not found")
        if not user.role.is_admin:
            session = self.repo.get_session(att.session_id)
            if session is None or session.user_id != user.id:
                raise HTTPException(status_code=403, detail="Access denied")
        storage = get_storage()
        if not storage.exists(att.storage_path):
            raise HTTPException(status_code=404, detail="File not found on server")
        return storage.open_stream(att.storage_path), att.filename, att.content_type

    # ── 메시지 전송 (SSE) ──
    # async (ADR-0026): 토큰 루프가 await astream이라 클라이언트 중단이 모델까지 전파된다.
    # 블로킹 사이드콜(첨부 저장·RAG·추출·메모리)은 run_in_threadpool로 이벤트 루프를 보호한다.
    async def stream_message(
        self,
        session_id: int,
        user: User,
        content: str,
        llm_resource_id: int | None = None,
        rag_group: str | None = None,
        files: list[FileAttachment] | None = None,
        skill_ids: list[str] | None = None,
    ) -> AsyncIterator[str]:
        session = self.get_session_owned(session_id, user)
        # 소속 어시스턴트: 바인딩 시 프롬프트·모델·지식·도구를 강제(한정 이용).
        # 요청 override(llm_resource_id·rag_group·skill_ids)는 무시한다 — 서버에서 강제.
        assistant = self._resolve_assistant(session)
        # 소속 프로젝트: 지침·지식(rag_group)을 대화에 자동 주입. 일반 대화면 None.
        project = self._resolve_project(session)
        if assistant is not None:
            llm_resource_id = assistant.llm_resource_id
            rag_group = assistant.rag_group
            skill_ids = None
            project = None  # 상호 배타 — 어시스턴트 세션엔 프로젝트 주입 없음
        elif project is not None and not rag_group:
            # 프로젝트에 지식이 있고 요청이 rag_group을 명시하지 않으면 프로젝트 지식베이스로 자동 설정.
            rag_group = project.rag_group
        # 첫 왕복(이 턴 전 메시지 0건)이면 종료 후 제목 자동생성.
        is_first = len(self.repo.list_messages(session.id)) == 0
        # 원문(clean)만 영속 — 사전 주입 컨텍스트·첨부 바이트는 그래프 입력/스토리지에만.
        user_msg = self.repo.add_message(session.id, "user", content)
        # 진행 단계 신호 — 첫 토큰 이전의 서버 작업을 사용자에게 표시.
        # 각 yield는 즉시 flush되므로 뒤따르는 blocking 작업(추출 등) 전에 클라이언트에 도달한다.
        if files:
            yield _sse("status", {"phase": "uploading"})
        await run_in_threadpool(self._persist_attachments, session, user_msg.id, files)
        llm_config = self._resolve_llm_config(llm_resource_id, assistant)
        # 커넥터·플러그인 도구 레지스트리 조립. 실모델일 때만(MCP 로드는 스레드로).
        # 어시스턴트 세션이면 어시스턴트 도구로 치환(한정 이용).
        registry = await self._registry_for_run(session, user, llm_config, assistant)
        text = await run_in_threadpool(self._augment_with_rag, user, content, rag_group)
        if files:
            yield _sse(
                "status",
                {"phase": "extracting", "filename": files[0].filename if len(files) == 1 else None},
            )
        # 파일 있으면 멀티모달. 추출(markitdown)은 블로킹이라 스레드로.
        graph_content = await run_in_threadpool(_build_graph_content, text, files)
        # 장기 메모리 주입: 관련 메모리를 system prompt로 렌더해 맨 앞에 둔다.
        # LLM·임베더는 DB 리소스에서 해석(env 미참조). 비활성(기본)이면 DB 조회 생략.
        mem_llm, mem_embedder = (
            self._resolve_memory_configs() if memory.is_enabled() else (None, None)
        )
        graph_messages: list = []
        # 프로젝트 지침 + 활성 스킬 본문을 system prompt로 합성해 맨 앞에 둔다.
        # 우선순위: project.instructions < 활성 스킬(요청 순).
        system_text = self._compose_system_prompt(project, user, skill_ids, assistant)
        if system_text:
            graph_messages.append(SystemMessage(content=system_text))
        mem_str = await run_in_threadpool(memory.search, user.id, content, mem_llm, mem_embedder)
        if mem_str:
            graph_messages.append(
                SystemMessage(content=load_system_prompt(long_term_memory=mem_str))
            )
        graph_messages.append(HumanMessage(content=graph_content))
        graph_input: Any = {"messages": graph_messages}
        yield _sse("status", {"phase": "thinking"})  # 그래프 실행 직전 — 첫 토큰 대기
        async for frame in self._run(
            session,
            user,
            graph_input,
            user_content=content,
            is_first=is_first,
            llm_config=llm_config,
            registry=registry,
        ):
            yield frame

    async def regenerate(
        self, session_id: int, user: User, llm_resource_id: int | None = None
    ) -> AsyncIterator[str]:
        """마지막 답변을 새로 생성 — 직전 assistant 턴을 교체.

        마지막 user 메시지 U 이후(직전 답변)를 DB에서 제거하고, 스레드 리비전을 +1 해 체크포인터
        브랜치를 포크한 뒤, 재구성한 히스토리 [m0..U]를 새 스레드에 seed해 재실행한다. 이후 일반
        전송은 새 리비전 스레드를 이어가므로 맥락이 유지된다.

        제약(1차): tool/HITL이 섞인 턴의 LangChain 메시지 복원은 생략(best-effort — 텍스트 턴 기준).
        """
        session = self.get_session_owned(session_id, user)
        messages = self.repo.list_messages(session.id)
        last_user_idx = next(
            (i for i in range(len(messages) - 1, -1, -1) if messages[i].role == "user"), None
        )
        if last_user_idx is None:
            raise HTTPException(status_code=400, detail="재생성할 사용자 메시지가 없습니다.")

        # 직전 답변 턴(마지막 user 이후) 제거 + 스레드 포크.
        self.repo.delete_messages(messages[last_user_idx + 1 :])
        session = self.repo.bump_thread_rev(session)

        # 재구성 히스토리 [m0..U] → 새 스레드 seed (tool 메시지는 생략).
        graph_messages: list = []
        for m in messages[: last_user_idx + 1]:
            if m.role == "user":
                graph_messages.append(HumanMessage(content=m.content))
            elif m.role == "assistant":
                graph_messages.append(AIMessage(content=m.content))
        last_user_content = messages[last_user_idx].content
        # 어시스턴트 세션(한정 이용): 모델·도구·지침을 강제, 요청 override 무시.
        assistant = self._resolve_assistant(session)
        if assistant is not None:
            llm_resource_id = assistant.llm_resource_id
            system_text = self._compose_system_prompt(None, user, None, assistant)
            if system_text:
                graph_messages.insert(0, SystemMessage(content=system_text))
        llm_config = self._resolve_llm_config(llm_resource_id, assistant)
        registry = await self._registry_for_run(session, user, llm_config, assistant)
        yield _sse("status", {"phase": "thinking"})
        async for frame in self._run(
            session,
            user,
            {"messages": graph_messages},
            user_content=last_user_content,
            is_first=False,
            llm_config=llm_config,
            registry=registry,
        ):
            yield frame

    def delete_memory(self, user: User) -> None:
        """현재 사용자의 모든 장기 메모리 삭제. LLM·임베더는 DB 리소스에서 해석."""
        mem_llm, mem_embedder = self._resolve_memory_configs()
        memory.delete_all(user.id, mem_llm, mem_embedder)

    @staticmethod
    def validate_files(files: list[FileAttachment] | None) -> None:
        """타입·크기 검증. 스트림 시작 전에 호출해 깔끔한 400을 반환한다.

        (제너레이터 내부에서 raise하면 스트림 응답 중간이라 400이 전달되지 않으므로 사전 검증.)
        """
        if not files:
            return
        for f in files:
            if f.content_type not in ALL_SUPPORTED_TYPES:
                raise HTTPException(
                    status_code=400, detail=f"Unsupported file type: {f.content_type}"
                )
            try:
                size = len(base64.b64decode(f.data))
            except Exception as e:  # noqa: BLE001
                raise HTTPException(
                    status_code=400, detail=f"Invalid file data: {f.filename}"
                ) from e
            if size > MAX_FILE_SIZE:
                raise HTTPException(
                    status_code=400,
                    detail=f"File {f.filename} exceeds {MAX_FILE_SIZE // (1024 * 1024)}MB",
                )

    def _persist_attachments(
        self, session: ChatSession, message_id: int, files: list[FileAttachment] | None
    ) -> None:
        """첨부 저장·메타 영속. 타입/크기는 validate_files가 사전 검증."""
        if not files:
            return
        storage = get_storage()
        for f in files:
            storage_path, size = storage.save_base64(f.data, session.id, f.filename)
            self.repo.add_attachment(
                message_id=message_id,
                session_id=session.id,
                filename=f.filename,
                content_type=f.content_type,
                file_size=size,
                storage_path=storage_path,
            )

    def _resolve_project(self, session: ChatSession) -> Project | None:
        """세션의 소속 프로젝트. 일반 대화(project_id NULL)면 None."""
        if not session.project_id:
            return None
        return ProjectRepository(self.session).get(session.project_id)

    def _resolve_assistant(self, session: ChatSession) -> Assistant | None:
        """세션의 소속 어시스턴트. 미바인딩이면 None. 바인딩 시 설정을 강제(한정 이용)."""
        if not getattr(session, "assistant_id", None):
            return None
        return AssistantService(self.session).resolve(session.assistant_id)

    def _compose_system_prompt(
        self,
        project: Project | None,
        user: User,
        skill_ids: list[str] | None,
        assistant: Assistant | None = None,
    ) -> str | None:
        """프로젝트 지침 + 활성 스킬 본문을 system prompt 텍스트로 합성.

        어시스턴트 세션(한정 이용)이면 체인을 **대체**한다: 어시스턴트 지침으로
        고정하고 프로젝트 지침·사용자 스킬은 배제한다(치환, 누적 아님).
        """
        if assistant is not None:
            body = assistant.instructions.strip()
            return body or None
        return self._compose_system_prompt_cumulative(project, user, skill_ids)

    def _compose_system_prompt_cumulative(
        self, project: Project | None, user: User, skill_ids: list[str] | None
    ) -> str | None:
        """프로젝트 지침 + 활성 스킬 본문 누적 합성 (일반/프로젝트 세션).

        우선순위(위→아래 누적): project.instructions < 프로젝트 기본 스킬 < 요청 스킬.
        프로젝트 기본 스킬은 대화에 자동 적용되고, 요청 스킬이 뒤에 더해진다(순서=우선순위, 중복 제거).
        비면 None.
        """
        parts: list[str] = []
        if project is not None and project.instructions.strip():
            parts.append(project.instructions.strip())
        effective: list[str] = []
        if project is not None:
            effective.extend(ProjectRepository(self.session).list_skill_ids(project.id))
        if skill_ids:
            effective.extend(skill_ids)
        seen: set[str] = set()
        ordered = [sid for sid in effective if not (sid in seen or seen.add(sid))]
        if ordered:
            parts.extend(SkillService(self.session).bodies_for(ordered, user))
        return "\n\n".join(parts) if parts else None

    def _augment_with_rag(self, user: User, content: str, rag_group: str | None) -> str:
        """rag_group이 있으면 검색 컨텍스트를 사전 주입. 결과 없으면 원문 그대로."""
        if not rag_group:
            return content
        context = RagService(self.session).rag_context(user, rag_group, content)
        if not context:
            return content
        return f"{content}\n\nContext from knowledge base:\n{context}"

    def _resolve_llm_config(
        self, llm_resource_id: int | None, assistant: Assistant | None = None
    ) -> LlmConfig | None:
        """요청 llm_resource_id → LlmConfig. 미지정/무효면 기본(최고 priority 활성 chat 리소스).

        LLM 선택은 전적으로 DB에서 온다(env 미참조). 활성 chat 리소스가 없으면 None → Fake 폴백.
        어시스턴트 세션이면 번들의 내장도구(code_interpreter 등 — ADR-0036)를 config에 주입한다.
        """
        repo = LlmResourceRepository(self.session)
        resource = None
        if llm_resource_id is not None:
            r = repo.get(llm_resource_id)
            if r is not None and r.is_active and r.resource_type == "chat":
                resource = r
        if resource is None:
            resource = repo.default_chat_model()
        if resource is None:
            return None
        cfg = _config_from_resource(resource)
        # 실행 경로는 backend+provider+폴백으로 결정(ADR-0037 §8). API일 때만 내장도구를 LlmConfig로
        # 주입 → Responses 경로(azure/openai). SANDBOX/NONE이면 주입 안 함(SANDBOX는 _build_registry가
        # 로컬 ToolSpec으로 등록 — ChatLiteLLM 함수호출 유지).
        if (
            assistant is not None
            and settings.resolve_code_interpreter_mode(cfg.provider) is CodeInterpreterMode.API
        ):
            builtin = self._assistant_builtin_tools(assistant)
            if builtin:
                cfg = replace(cfg, builtin_tools=builtin)
        return cfg

    def _assistant_builtin_tools(self, assistant: Assistant) -> tuple[str, ...]:
        """어시스턴트 번들의 builtin_tool 아이템 → 내장도구 이름 튜플 (ADR-0036).

        azure provider 모델에서만 build_chat_model이 Responses 경로로 활성화한다(비-azure면 무시).
        """
        names = [
            str(it.config["tool"])
            for it in AssistantService(self.session).items_of(assistant.id)
            if it.item_type == "builtin_tool" and (it.config or {}).get("tool")
        ]
        return tuple(names)

    def _resolve_memory_configs(self) -> tuple[LlmConfig | None, LlmConfig | None]:
        """메모리용 (추출 LLM, 임베더) 설정을 DB 리소스에서 해석 — env 미참조.

        추출 LLM = 기본 chat 리소스, 임베더 = 기본 embedding 리소스. 어느 하나라도 없으면 None.
        """
        repo = LlmResourceRepository(self.session)
        chat = repo.default_chat_model()
        emb = repo.default_embedding_model()
        llm = _config_from_resource(chat) if chat is not None else None
        embedder = _config_from_resource(emb) if emb is not None else None
        return llm, embedder

    # ── 도구 레지스트리 조립 (커넥터·플러그인 wiring — ADR-0022 §3 / ADR-0030 §4) ──
    def _build_registry(
        self,
        user: User,
        assistant: Assistant | None = None,
        *,
        thread_id: str,
        provider: str | None = None,
    ) -> ToolRegistry:
        """요청별 도구 레지스트리를 조립한다.

        - 일반/프로젝트: base(ask_user) ∪ 활성 커넥터(사용자 소유) ∪ 설치·활성 플러그인 커넥터.
        - 어시스턴트(한정 이용): base ∪ **어시스턴트 커넥터·tool_policy로 치환**.
          사용자 개인 커넥터·설치 플러그인과 합집합하지 않는다(관리자 설정에 한정).

        도구 로드(MCP)는 engine에 위임(ADR-0005). tool_policy가 지정한 도구는 AUTO로 승격.
        로드 실패·이름 충돌은 건너뛴다(챗을 막지 않음).

        local 샌드박스 백엔드(ADR-0037)이고 어시스턴트가 code_interpreter를 켰으면, 대화 thread에
        바인딩된 로컬 code_interpreter 도구를 등록한다(HITL 적용). tool_policy로 AUTO면 승격.
        """
        reg = ToolRegistry([ASK_USER_TOOL])
        conn_repo = ConnectorRepository(self.session)
        servers: list[McpServer] = []
        auto_names: set[str] = set()
        if assistant is not None:
            # 어시스턴트 번들 구성(connector·tool_policy)만으로 치환.
            for it in AssistantService(self.session).items_of(assistant.id):
                if it.item_type == "connector" and it.ref_id:
                    c = conn_repo.get(it.ref_id)
                    if c is not None and c.mcp_url:
                        servers.append(
                            McpServer(url=c.mcp_url, token=c.credential_ref, name=c.name)
                        )
                elif it.item_type == "tool_policy":
                    cfg = it.config or {}
                    if cfg.get("tool") and str(cfg.get("tier", "")).upper() == "AUTO":
                        auto_names.add(str(cfg["tool"]))
        else:
            for c in conn_repo.list_by_user(user.id, enabled_only=True):
                if c.mcp_url:
                    servers.append(McpServer(url=c.mcp_url, token=c.credential_ref, name=c.name))
            # 설치 플러그인 기여: 커넥터 참조 + tool_policy 위험 승격.
            contrib = PluginService(self.session).active_contributions(user)
            for cid in contrib["connector"]:
                c = conn_repo.get(cid)
                if c is not None and c.mcp_url:
                    servers.append(McpServer(url=c.mcp_url, token=c.credential_ref, name=c.name))
            auto_names = {
                str(cfg.get("tool"))
                for cfg in contrib["tool_policy"]
                if cfg.get("tool") and str(cfg.get("tier", "")).upper() == "AUTO"
            }
        for spec in load_mcp_specs(servers):
            s: ToolSpec = replace(spec, risk=RiskTier.AUTO) if spec.name in auto_names else spec
            reg.register_or_skip(s)
        # ADR-0037 §8: 실행 경로가 SANDBOX로 해석될 때 로컬 code interpreter 도구 등록.
        # (local 백엔드, 또는 azure_hosted+폴백에서 provider가 호스티드 미지원일 때.)
        ci_mode = settings.resolve_code_interpreter_mode(provider or "")
        if (
            ci_mode is CodeInterpreterMode.SANDBOX
            and assistant is not None
            and CODE_INTERPRETER_TOOL in self._assistant_builtin_tools(assistant)
        ):
            client = SandboxClient(
                SandboxConfig(
                    base_url=settings.sandbox_url,
                    exec_timeout_s=settings.sandbox_exec_timeout_s,
                )
            )
            ci_spec = build_code_interpreter_tool(
                client,
                thread_id=thread_id,
                tenant_id=str(user.id),  # per-tenant 쿼터 집계(ADR-0037 §4)
                display_sink=self._code_displays.extend,
            )
            if CODE_INTERPRETER_TOOL in auto_names:
                ci_spec = replace(ci_spec, risk=RiskTier.AUTO)
            reg.register_or_skip(ci_spec)
        return reg

    async def _registry_for_run(
        self,
        session: ChatSession,
        user: User,
        llm_config: LlmConfig | None,
        assistant: Assistant | None = None,
    ) -> ToolRegistry | None:
        """실모델(llm_config 있음)에서만 요청별 레지스트리를 조립. Fake 폴백은 None(기본 레지스트리).

        MCP 로드는 blocking(네트워크)이라 스레드풀로 격리한다. thread_id는 _run과 동일 규칙
        (f"{session.id}:{session.thread_rev}")으로 파생 — code interpreter 세션 키(ADR-0037 §2).
        """
        if llm_config is None:
            return None
        thread_id = f"{session.id}:{session.thread_rev}"
        provider = llm_config.provider  # 실행 경로 해석에 필요(ADR-0037 §8)
        return await run_in_threadpool(
            lambda: self._build_registry(
                user, assistant, thread_id=thread_id, provider=provider
            )
        )

    def _persist_code_displays(self, session_id: int, user_id: int) -> list[tuple[str, dict]]:
        """샌드박스 code interpreter가 생성한 display를 아티팩트로 영속 (ADR-0037 §6).

        `self._code_displays`를 드레인해 아티팩트 버전으로 남기고 SSE 프레임을 반환한다.
        - **image/***: 바이트를 MinIO에 저장, content=오브젝트 키(규약 — raw 엔드포인트가 해석), artifact_end만.
        - **text/html**(pandas 표·plotly 등): HTML 텍스트를 content로 바로 저장, artifact_delta로 실어
          포털 SANDBOXED iframe이 즉시 렌더(지연로드 불필요).
        포털이 즉시 표시하도록 기존 artifact_start/delta/end SSE 계약을 재사용한다.
        MinIO·DB 블로킹이라 호출부가 run_in_threadpool로 감싼다.
        """
        if not self._code_displays:
            return []
        # in-place clear — 싱크(self._code_displays.extend)가 이 리스트 객체에 바인딩돼 있어
        # 재할당하면 이후 실행의 display가 유실된다(동일 run의 다중 tool_call 대비).
        displays = list(self._code_displays)
        self._code_displays.clear()
        storage = get_storage()
        art_repo = ArtifactRepository(self.session)
        frames: list[tuple[str, dict]] = []
        for d in displays:
            mime = str(d.get("mime", ""))
            data = d.get("data")
            if not isinstance(data, str):
                continue
            identifier = f"code-{uuid.uuid4().hex[:12]}"
            delta: str | None = None
            if mime.startswith("image/"):
                ext = (mime.split("/", 1)[1].split("+")[0] or "png")[:8]
                try:
                    content, _size = storage.save_base64(data, session_id, f"{identifier}.{ext}")
                except Exception:
                    logger.exception("code_display_upload_failed")
                    continue
            elif mime == "text/html":
                content = data  # HTML 텍스트 그대로 — SANDBOXED iframe 렌더(ADR-0013)
                delta = data
            else:
                continue  # 그 외 mime(text/plain 등)는 본문 텍스트로 이미 흐름 — 후속.
            try:
                res = art_repo.upsert_version(
                    session_id=session_id,
                    user_id=user_id,
                    identifier=identifier,
                    artifact_type=mime,
                    title="코드 실행 결과",
                    content=content,
                )
            except Exception:
                logger.exception("code_display_persist_failed")
                continue
            frames.append(
                ("artifact_start", {"identifier": identifier, "artifact_type": mime, "title": "코드 실행 결과"})
            )
            if delta is not None:
                frames.append(("artifact_delta", {"identifier": identifier, "delta": delta}))
            frames.append(
                (
                    "artifact_end",
                    {"identifier": identifier, "version": res["version"], "artifact_id": res["artifact_id"]},
                )
            )
        return frames

    # ── 승인 결정 → 재개 (SSE) ──
    async def resume(
        self, session_id: int, user: User, group_key: str, decisions: list[ApprovalDecision]
    ) -> AsyncIterator[str]:
        session = self.get_session_owned(session_id, user)
        pending = {
            row.tool_call_id: row for row in self.repo.pending_by_group(session.id, group_key)
        }
        if not pending:
            raise HTTPException(status_code=409, detail="No pending approvals for this group")

        now = datetime.utcnow()
        decision_map: dict[str, dict[str, Any]] = {}
        for d in decisions:
            row = pending.get(d.tool_call_id)
            if row is None:
                continue  # 알 수 없는 tool_call_id는 무시
            if row.expires_at and row.expires_at < now:
                self.repo.mark(row, ApprovalStatus.EXPIRED, user.id)
                decision_map[d.tool_call_id] = {"approved": False, "reason": "만료됨"}
                continue
            approved = d.approved
            args = d.args if (row.allow_edit and d.args) else row.args
            self.repo.mark(
                row,
                ApprovalStatus.APPROVED if approved else ApprovalStatus.REJECTED,
                user.id,
            )
            decision_map[d.tool_call_id] = {
                "approved": approved,
                "args": args,
                "reason": None if approved else "사용자 거부",
            }

        # 결정 누락된 PENDING은 거부로 마킹 (fail-safe, ADR-0008 §5)
        for tool_call_id, row in pending.items():
            if tool_call_id not in decision_map:
                self.repo.mark(row, ApprovalStatus.REJECTED, user.id)
                decision_map[tool_call_id] = {"approved": False, "reason": "미결정(기본 거부)"}

        yield _sse("status", {"phase": "thinking"})  # 재개 후 모델 재호출 대기
        # 재개 시에도 실모델을 쓰도록 llm_config를 재해석해 주입한다. 생략하면 _resolve_model이
        # 기본(Fake)로 폴백해 재개 답변이 가짜가 된다. 원 요청의 모델 선택은 미영속이라 기본 chat 리소스를 쓴다.
        # 레지스트리도 재조립 — 승인된 커넥터·플러그인 도구가 tools 노드에서 실제 핸들러로 실행되게 한다.
        assistant = self._resolve_assistant(session)
        llm_config = self._resolve_llm_config(
            assistant.llm_resource_id if assistant else None, assistant
        )
        registry = await self._registry_for_run(session, user, llm_config, assistant)
        async for frame in self._run(
            session, user, Command(resume=decision_map), llm_config=llm_config, registry=registry
        ):
            yield frame

    # ── 되묻기 응답 → 재개 (SSE, ADR-0025 §4) ──
    async def resume_clarify(
        self, session_id: int, user: User, tool_call_id: str, text: str | None, value: str | None
    ) -> AsyncIterator[str]:
        """사용자의 되묻기 응답으로 그래프를 재개한다.

        승인(resume)과 달리 감사 테이블이 없다 — 되묻기는 안전 결정이 아니라 대화 내용이라
        답변이 `ToolMessage`(role=tool)로 영속된다(그래프 tools 노드). pending 여부는 체크포인트가
        권위(소유자 검증은 get_session_owned, tool_call_id 일치는 재개 시 그래프가 판정).
        """
        session = self.get_session_owned(session_id, user)
        resume_value = {tool_call_id: {"text": text, "value": value}}
        yield _sse("status", {"phase": "thinking"})
        # 재개 답변도 실모델로 생성 — llm_config 미주입 시 Fake 폴백(위 resume와 동일 이유).
        # 레지스트리 재조립 — 되묻기 후 모델이 재계획하며 커넥터·플러그인 도구를 다시 호출할 수 있다.
        assistant = self._resolve_assistant(session)
        llm_config = self._resolve_llm_config(
            assistant.llm_resource_id if assistant else None, assistant
        )
        registry = await self._registry_for_run(session, user, llm_config, assistant)
        async for frame in self._run(
            session, user, Command(resume=resume_value), llm_config=llm_config, registry=registry
        ):
            yield frame

    # ── 공통 그래프 실행 루프 (토큰 스트리밍 + HITL + 제목, ADR-0011·0026) ──
    async def _run(
        self,
        session: ChatSession,
        user: User,
        graph_input: Any,
        *,
        user_content: str | None = None,
        is_first: bool = False,
        llm_config: LlmConfig | None = None,
        registry: ToolRegistry | None = None,
    ) -> AsyncIterator[str]:
        configurable: dict[str, Any] = {
            # 스레드 리비전 포함 — 재생성 시 포크된 브랜치를 쓴다.
            "thread_id": f"{session.id}:{session.thread_rev}",
            "role": str(user.role),
            "auto_approve_tools": list(_auto_approve_for(user.role)),
        }
        if llm_config is not None:
            configurable["llm_config"] = llm_config  # 리졸버가 해석
        if registry is not None:
            # 커넥터·플러그인 도구 포함 요청별 레지스트리. 리졸버가 모델에 bind하고
            # gate/tools 노드가 이 레지스트리로 승인·실행한다. None이면 그래프 기본(데모) 레지스트리.
            configurable["tool_registry"] = registry
        # 관측: Langfuse 콜백 핸들러·metadata를 run config에 병합. 도메인이 컨텍스트
        # 값(user·session·tags)을 주입하고, 비활성 시 build_run_config는 {}를 반환(분기 불필요).
        run_cfg = build_run_config(
            TraceContext(user_id=user.id, session_id=str(session.id), tags=("chat",))
        )
        config = {"configurable": configurable, **run_cfg}

        # 아티팩트 파서: assistant 토큰을 chat 본문과 아티팩트 이벤트로 가른다.
        parser = ArtifactStreamParser()
        art_repo = ArtifactRepository(self.session)
        display_parts: list[str] = []  # 칩 포함 chat 본문(영속·제목용)
        created_version_rows: list[int] = []  # 이번 assistant 턴에 생성된 아티팩트 버전 행
        current_artifact: dict[str, Any] | None = None
        streamed_any = False  # 현재 assistant 턴에 토큰이 흘렀는지(fake 폴백 판정)
        full_answer = ""  # 전체 답변(제목 입력)
        # 호스티드 code interpreter 실행 코드 중복 방지(ADR-0036 2단계). id→(code,status),
        # 블록이 여러 청크에 재등장해도 변경 시에만 재방출. 라이브 SSE만(영속 안 함).
        emitted_code_calls: dict[str, tuple[str, str]] = {}
        # 로컬 샌드박스 code_interpreter tool_call id→code (ADR-0037). AIMessage에서 기록해두고
        # ToolMessage(실행 완료) 때 code_execution(status=done)으로 방출 — 승인 전 오탐 방지.
        code_call_codes: dict[str, str] = {}

        def _emit(events: Any) -> Iterator[str]:
            """파서 이벤트 → SSE. ARTIFACT_END에서 버전 영속."""
            nonlocal current_artifact
            for ev in events:
                if ev.type is EventType.CONTENT:
                    display_parts.append(ev.text)
                    yield _sse("content", {"delta": ev.text})
                elif ev.type is EventType.ARTIFACT_START:
                    current_artifact = {
                        "identifier": ev.identifier or "artifact",
                        "type": ev.artifact_type or "text/markdown",
                        "title": ev.title or "",
                        "content": "",
                    }
                    label = current_artifact["title"] or current_artifact["identifier"]
                    chip = f"\n\n[📎 {label}](artifact:{current_artifact['identifier']})\n\n"
                    display_parts.append(chip)  # 버블엔 칩만, 본문은 캔버스로
                    yield _sse("content", {"delta": chip})
                    yield _sse(
                        "artifact_start",
                        {
                            "identifier": current_artifact["identifier"],
                            "artifact_type": current_artifact["type"],
                            "title": current_artifact["title"],
                        },
                    )
                elif ev.type is EventType.ARTIFACT_DELTA:
                    if current_artifact is not None:
                        current_artifact["content"] += ev.text
                    yield _sse(
                        "artifact_delta",
                        {
                            "identifier": current_artifact["identifier"]
                            if current_artifact
                            else None,
                            "delta": ev.text,
                        },
                    )
                elif ev.type is EventType.ARTIFACT_END:
                    version = None
                    ident = None
                    if current_artifact is not None:
                        ident = current_artifact["identifier"]
                        try:
                            res = art_repo.upsert_version(
                                session_id=session.id,
                                user_id=user.id,
                                identifier=ident,
                                artifact_type=current_artifact["type"],
                                title=current_artifact["title"],
                                content=current_artifact["content"],
                            )
                            created_version_rows.append(res["version_row_id"])
                            version = res["version"]
                        except Exception:
                            logger.exception("artifact_persist_failed")
                    current_artifact = None
                    yield _sse("artifact_end", {"identifier": ident, "version": version})

        try:
            # async astream: await 지점에서 클라이언트 취소가 모델까지 전파된다.
            async for mode, chunk in _graph.astream(
                graph_input, config=config, stream_mode=["updates", "messages"]
            ):
                if mode == "messages":
                    # 호스티드 code interpreter 실행 코드 → SSE `code_execution`(ADR-0036 2단계).
                    # 텍스트보다 먼저 방출 — UI가 "실행 중 코드"를 답변 앞에 보이게.
                    for call in _chunk_code_calls(chunk):
                        key = call["id"] or "ci"
                        cur = (call["code"], call["status"])
                        if call["code"] and emitted_code_calls.get(key) != cur:
                            emitted_code_calls[key] = cur
                            yield _sse("code_execution", call)
                    text = _chunk_text(chunk)
                    if text:
                        streamed_any = True
                        for _s in _emit(parser.feed(text)):
                            yield _s
                    continue

                # mode == "updates"
                if "__interrupt__" in chunk:
                    payload = chunk["__interrupt__"][0].value
                    # 되묻기: 승인과 달리 감사 테이블 없이 대화 메시지로만 영속.
                    # 질문·보기를 그대로 내고 스트림 종료 → /clarify POST로 재개.
                    if payload.get("type") == "clarification_required":
                        yield _sse("clarification_required", payload["requests"][0])
                        return
                    # approval_required — tool call 승인 중단.
                    group_key = uuid.uuid4().hex
                    self.repo.save_approvals(
                        session.id,
                        user.id,
                        group_key,
                        payload["requests"],
                        settings.chat_approval_ttl_seconds,
                    )
                    yield _sse("approval_required", {"group_key": group_key, **payload})
                    return  # 스트림 종료 → 승인 POST로 재개

                for update in chunk.values():
                    if not isinstance(update, dict):
                        continue
                    for msg in update.get("messages", []) or []:
                        if isinstance(msg, AIMessage):
                            # 토큰이 안 나온 모델(fake)은 완결본을 파서에 통과시킨다.
                            if not streamed_any:
                                for _s in _emit(parser.feed(msg.content or "")):
                                    yield _s
                            for _s in _emit(parser.flush()):
                                yield _s
                            display = "".join(display_parts)
                            full_answer += display
                            tool_calls = getattr(msg, "tool_calls", None) or None
                            # 로컬 code_interpreter tool_call의 코드 기록(ToolMessage 때 방출용, ADR-0037).
                            for tc in tool_calls or []:
                                if tc.get("name") == CODE_INTERPRETER_TOOL and tc.get("id"):
                                    code_call_codes[str(tc["id"])] = str(
                                        (tc.get("args") or {}).get("code", "")
                                    )
                            saved = self.repo.add_message(
                                session.id, "assistant", display, tool_calls
                            )
                            if created_version_rows:
                                try:
                                    art_repo.set_versions_message_id(created_version_rows, saved.id)
                                except Exception:
                                    logger.exception("artifact_link_failed")
                            # 다음 assistant 턴(툴 루프) 대비 리셋
                            parser = ArtifactStreamParser()
                            display_parts = []
                            created_version_rows = []
                            current_artifact = None
                            streamed_any = False
                        else:  # ToolMessage 등
                            self.repo.add_message(session.id, "tool", msg.content or "", None)
                            yield _sse(
                                "message",
                                {"role": "tool", "content": msg.content, "tool_calls": None},
                            )
                            # 로컬 샌드박스 실행 완료 → 코드 노출 + 생성된 플롯을 아티팩트로 영속(ADR-0037).
                            if getattr(msg, "name", None) == CODE_INTERPRETER_TOOL:
                                tcid = str(getattr(msg, "tool_call_id", "") or "")
                                yield _sse(
                                    "code_execution",
                                    # status=completed — 포털 CodeExecutionPanel이 !completed를 "실행 중"으로 봄.
                                    {"id": tcid, "code": code_call_codes.get(tcid, ""), "status": "completed"},
                                )
                                for name, payload in await run_in_threadpool(
                                    self._persist_code_displays, session.id, user.id
                                ):
                                    yield _sse(name, payload)

            # 스트림 정상 종료 — 첫 대화면 제목 자동생성. 제목 LLM = 이번 턴 DB 설정.
            # 제목 생성은 블로킹 LLM 호출이라 스레드로 격리.
            if is_first and user_content and full_answer.strip():
                title = await run_in_threadpool(
                    self._maybe_generate_title, session, user_content, full_answer, llm_config
                )
                if title:
                    yield _sse("title", {"title": title})
            yield _sse("done", {"session_id": session.id})
            # done 이후 장기 메모리 적재 — 블로킹(LLM+벡터)이라 스레드로 격리.
            # LLM·임베더는 DB 리소스에서 해석(env 미참조).
            if user_content and full_answer.strip() and memory.is_enabled():
                mem_llm, mem_embedder = self._resolve_memory_configs()
                await run_in_threadpool(
                    memory.add,
                    user.id,
                    [
                        {"role": "user", "content": user_content},
                        {"role": "assistant", "content": full_answer},
                    ],
                    mem_llm,
                    mem_embedder,
                )
        except (asyncio.CancelledError, GeneratorExit):
            # 사용자 중단(ADR-0025 §5 / ADR-0026): 클라이언트 연결 종료 시 async 태스크가 취소되면
            # await astream에서 CancelledError가, Starlette의 aclose()에선 GeneratorExit가 올라온다.
            # 취소는 모델 astream까지 전파돼 토큰 생성·과금이 멈춘다. 진행 중이던 assistant 토큰(미영속)을
            # status="aborted"로 저장해 새로고침 후에도 보이게 한다. display_parts는 노드 완료 시 리셋되므로
            # 비어 있으면(=이미 완결·영속) 저장 안 함 → 중복 방지("표시용", 체크포인트 미커밋).
            # 취소 컨텍스트라 await/yield 금지 — **별도 세션**으로 동기 저장 후 재전파만(teardown 경합 회피).
            partial = "".join(display_parts)
            if partial.strip():
                try:
                    with Session(engine) as abort_session:
                        ChatRepository(abort_session).add_message(
                            session.id, "assistant", partial, None, status="aborted"
                        )
                except Exception:
                    logger.exception("aborted_partial_persist_failed")
            raise
        except Exception as e:  # noqa: BLE001 — SSE로 오류 통지 후 종료
            logger.exception("chat_stream_failed")
            yield _sse("error", {"detail": str(e)})

    def _maybe_generate_title(
        self, session: ChatSession, user_content: str, answer: str, llm_config: LlmConfig | None
    ) -> str | None:
        """첫 대화 제목 생성 + 세션에 반영. LLM 설정(DB) 없거나 실패 시 None.

        NOTE(관측): 제목 LLM 호출은 **의도적으로 관측(Langfuse 콜백)에서 제외**한다. 같은 요청
        컨텍스트에서 콜백으로 추적하면 langfuse 5.x가 이 호출을 챗 그래프 트레이스에 병합하고
        루트 input/output·name을 덮어써 null로 만들어(= UI 상세 공백) 챗 트레이스를 망친다.
        제목은 보조 호출이라 챗 트레이스 가시성이 우선. (독립 트레이스 분리는 후속 과제.)
        """
        if llm_config is None:
            return None
        title = generate_title(user_content, answer, config=llm_config)
        if title:
            self.repo.rename_session(session, title)
            return title
        return None
