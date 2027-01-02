"""chat 도메인 라우터 (ADR-0008).

- 메시지 전송·승인 재개는 SSE(text/event-stream) 스트림.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import StreamingResponse
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.schema import GrantResponse, GrantsSetRequest
from src.domains.auth.dependencies import get_current_user, require_admin
from src.domains.chat.schema import (
    ApprovalResumeRequest,
    ChatHistoryItem,
    ChatHistoryListResponse,
    ClarifyResumeRequest,
    MessageRequest,
    MessageResponse,
    RegenerateRequest,
    SessionCreateRequest,
    SessionRenameRequest,
    SessionResponse,
)
from src.domains.chat.service import ChatService
from src.domains.user.model import User

router = APIRouter()

_SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


def _sse_response(stream: AsyncIterator[str]) -> StreamingResponse:
    """async 제너레이터를 SSE 응답으로 감싼다.

    메시지 전송·재생성(ADR-0044)은 RunHub 생성 런의 큐(`Run.stream()`)를 흘린다. 클라이언트 연결
    종료 시 Starlette가 이 **소비 제너레이터**를 취소하지만, 생성 producer는 별도 태스크라 계속 돌아
    답변을 끝까지 영속한다 — 연결 끊김 ≠ 중단. 새로고침 후 복원은 프론트가 `GET .../messages`를
    **폴링**해 완료를 감지한다(라이브 재접속 없음). 중단은 `/cancel`로만. (승인·되묻기 재개는 아직
    요청 수명에 직접 묶인 스트림이라 연결 종료 시 취소가 모델까지 전파된다 — Phase 1 범위.)
    """
    return StreamingResponse(stream, media_type="text/event-stream", headers=_SSE_HEADERS)


@router.post("/sessions", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[SessionResponse])
def create_session(
    req: SessionCreateRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[SessionResponse]:
    s = ChatService(session).create_session(
        user, req.title, project_id=req.project_id, assistant_id=req.assistant_id
    )
    return ApiResponse.ok(SessionResponse.from_model(s))


@router.get("/sessions", response_model=ApiResponse[list[SessionResponse]])
def list_sessions(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[SessionResponse]]:
    rows = ChatService(session).list_sessions(user)
    return ApiResponse.ok([SessionResponse.from_model(s) for s in rows])


# 개인 공유 (ADR-0037 §C3) — 'Shared with me'. 정적 경로는 /{session_id}보다 먼저 선언.
@router.get("/sessions/shared", response_model=ApiResponse[list[SessionResponse]])
def list_shared_sessions(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[SessionResponse]]:
    rows = ChatService(session).list_shared_sessions(user)
    return ApiResponse.ok([SessionResponse.from_model(s) for s in rows])


@router.get("/sessions/{public_id}/shares", response_model=ApiResponse[list[GrantResponse]])
def list_session_shares(
    public_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[GrantResponse]]:
    svc = ChatService(session)
    rows = svc.list_shares(svc.resolve_session_id(public_id), user)
    return ApiResponse.ok([GrantResponse.from_model(g) for g in rows])


@router.put("/sessions/{public_id}/shares", response_model=ApiResponse[list[GrantResponse]])
def set_session_shares(
    public_id: str,
    req: GrantsSetRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[GrantResponse]]:
    svc = ChatService(session)
    rows = svc.set_shares(svc.resolve_session_id(public_id), user, req.grants)
    return ApiResponse.ok([GrantResponse.from_model(g) for g in rows])


@router.patch("/sessions/{public_id}", response_model=ApiResponse[SessionResponse])
def rename_session(
    public_id: str,
    req: SessionRenameRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[SessionResponse]:
    svc = ChatService(session)
    s = svc.rename_session(svc.resolve_session_id(public_id), user, req.title)
    return ApiResponse.ok(SessionResponse.from_model(s))


@router.delete("/sessions/{public_id}", response_model=ApiResponse[None])
async def delete_session(
    public_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    svc = ChatService(session)
    await svc.delete_session(svc.resolve_session_id(public_id), user)
    return ApiResponse.ok(None)


@router.get("/sessions/{public_id}/messages", response_model=ApiResponse[list[MessageResponse]])
def get_messages(
    public_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[MessageResponse]]:
    svc = ChatService(session)
    session_id = svc.resolve_session_id(public_id)
    rows = svc.messages(session_id, user)
    att_map = svc.attachments_for([m.id for m in rows])
    return ApiResponse.ok([MessageResponse.from_model(m, att_map.get(m.id)) for m in rows])


@router.post("/sessions/{public_id}/messages")
async def send_message(
    public_id: str,
    req: MessageRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    """메시지 전송. 생성은 백그라운드 런으로 분리(ADR-0044) — 응답은 그 런 구독 스트림.

    CONFIRM 도구를 만나면 `event: approval_required`를 내고 스트림을 닫는다. 연결이 끊겨도
    생성은 계속되며, 새로고침 후 `GET .../messages` 폴링으로 완료를 받아본다.
    """
    svc = ChatService(session)
    session_id = svc.resolve_session_id(public_id)
    svc.validate_files(req.files)  # 런 시작 전 검증 → 깔끔한 400
    run = svc.begin_message_run(
        session_id, user, req.content, req.llm_resource_id, req.rag_group_id, req.files, req.skill_ids
    )
    return _sse_response(run.stream())


@router.post("/sessions/{public_id}/regenerate")
async def regenerate_message(
    public_id: str,
    req: RegenerateRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    """마지막 답변을 새로 생성(SSE) — 직전 assistant 턴 교체. 생성은 백그라운드 런(ADR-0044)."""
    svc = ChatService(session)
    run = svc.begin_regenerate_run(svc.resolve_session_id(public_id), user, req.llm_resource_id)
    return _sse_response(run.stream())


@router.post("/sessions/{public_id}/cancel", response_model=ApiResponse[None])
async def cancel_stream(
    public_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    """진행 중인 생성을 중단(ADR-0044) — producer 취소 → 부분응답 aborted. idempotent."""
    svc = ChatService(session)
    svc.cancel_run(svc.resolve_session_id(public_id), user)
    return ApiResponse.ok(None)


@router.delete("/memory", response_model=ApiResponse[None])
def delete_memory(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    """현재 사용자의 모든 장기 메모리 삭제."""
    ChatService(session).delete_memory(user)
    return ApiResponse.ok(None)


# ── 대화 이력(관리자 뷰) ──
# `/history/all`을 `/history/{message_id}`보다 먼저 선언 — 경로 매칭 우선순위.
@router.get("/history/all", response_model=ApiResponse[ChatHistoryListResponse])
def all_chat_history(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    search: str = "",
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[ChatHistoryListResponse]:
    """전체 사용자 대화 이력(질문·답변 페어) — 페이지네이션·검색. 관리자 전용."""
    return ApiResponse.ok(ChatService(session).all_history(limit, offset, search))


@router.get("/history/{message_id}", response_model=ApiResponse[ChatHistoryItem])
def chat_history_detail(
    message_id: int,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[ChatHistoryItem]:
    """대화 이력 상세(첨부 메타 포함). 관리자 전용."""
    return ApiResponse.ok(ChatService(session).history_detail(message_id))


@router.get("/attachments/{attachment_id}")
def download_attachment(
    attachment_id: int,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    """첨부 다운로드 — 소유자 또는 관리자. MinIO 객체를 프록시 스트림."""
    stream, filename, content_type = ChatService(session).download_attachment(user, attachment_id)
    disposition = f"attachment; filename*=UTF-8''{quote(filename)}"
    return StreamingResponse(
        stream, media_type=content_type, headers={"Content-Disposition": disposition}
    )


@router.post("/sessions/{public_id}/approvals")
async def submit_approvals(
    public_id: str,
    req: ApprovalResumeRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    """승인/거부 결정을 제출하고 그래프 실행을 이어서 스트림한다."""
    svc = ChatService(session)
    stream = svc.resume(svc.resolve_session_id(public_id), user, req.group_key, req.decisions)
    return _sse_response(stream)


@router.post("/sessions/{public_id}/clarify")
async def submit_clarification(
    public_id: str,
    req: ClarifyResumeRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    """되묻기(ask_user) 응답을 제출하고 그래프 실행을 이어서 스트림한다."""
    svc = ChatService(session)
    stream = svc.resume_clarify(
        svc.resolve_session_id(public_id), user, req.tool_call_id, req.answer.text, req.answer.value
    )
    return _sse_response(stream)
