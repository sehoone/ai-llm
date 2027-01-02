"""chat 도메인 테이블 (ADR-0008). schema: llmonl.

- `chat_session` / `chat_message`: 대화 영속.
- `chat_approval`: 승인 요청·결정의 감사 기록(재생방지·TTL·UI 이력).
  LangGraph 체크포인트와 **분리** — 체크포인트는 재개용, 이 테이블은 이력·인가용.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import NaiveDatetime
from sqlalchemy import Column
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel


def _uuid() -> str:
    return str(uuid.uuid4())


class ApprovalStatus(StrEnum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    EXPIRED = "EXPIRED"


class ChatSession(SQLModel, table=True):
    __tablename__ = "chat_session"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    # 외부 노출 식별자(uuid). URL `/chat/<public_id>`·API 경계·교차도메인 참조(artifact)에 쓰인다.
    # 내부 FK(chat_message.session_id 등)는 여전히 정수 id. (B안 — 불투명 URL, 내부 정수 유지)
    public_id: str = Field(default_factory=_uuid, index=True, unique=True)
    tenant_id: str = Field(index=True)  # ADR-0037 §A5
    user_id: int = Field(index=True)
    title: str = Field(default="New chat")
    # 소속 프로젝트. NULL = 일반 대화. 설정 시 project.instructions·지식(rag_group)이
    # 대화에 자동 주입된다(ChatService).
    project_id: str | None = Field(default=None, index=True)
    # 소속 어시스턴트. NULL = 일반/프로젝트 대화. 설정 시 어시스턴트의 프롬프트·모델·
    # 지식·도구가 강제된다(한정 이용 — ChatService). project_id와 상호 배타.
    assistant_id: str | None = Field(default=None, index=True)
    # LangGraph 스레드 리비전(재생성). thread_id = f"{id}:{thread_rev}".
    # 재생성 시 +1 해 체크포인터 브랜치를 포크한다(이전 답변 분기 폐기).
    thread_rev: int = Field(default=0)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class ChatMessage(SQLModel, table=True):
    __tablename__ = "chat_message"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    tenant_id: str = Field(index=True)  # ADR-0037 §A5
    session_id: int = Field(index=True)
    role: str  # "user" | "assistant" | "tool"
    content: str = Field(default="")
    # assistant의 tool_calls 또는 tool 메시지 메타 (JSONB)
    tool_calls: list[dict[str, Any]] | None = Field(default=None, sa_column=Column(JSONB))
    # 메시지 상태. "complete" | "generating"(생성 중 placeholder, ADR-0044) |
    # "aborted"(중단 시 부분 응답) | "error"(생성 실패 시 부분 응답).
    status: str = Field(default="complete")
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)


class ChatAttachment(SQLModel, table=True):
    """chat 메시지 첨부 메타. 파일 바이트는 MinIO 오브젝트(storage_path = 키)."""

    __tablename__ = "chat_attachment"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    tenant_id: str = Field(index=True)  # ADR-0037 §A5
    message_id: int = Field(index=True)
    session_id: int = Field(index=True)
    filename: str
    content_type: str
    file_size: int
    storage_path: str
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)


class ChatApproval(SQLModel, table=True):
    __tablename__ = "chat_approval"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    tenant_id: str = Field(index=True)  # ADR-0037 §A5
    session_id: int = Field(index=True)
    user_id: int = Field(index=True)
    group_key: str = Field(index=True)  # 한 번의 interrupt로 묶인 요청 묶음 식별자
    tool_call_id: str
    tool_name: str
    args: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSONB))
    tier: str = Field(default="CONFIRM")
    allow_edit: bool = Field(default=True)
    reason: str | None = Field(default=None)
    status: ApprovalStatus = Field(default=ApprovalStatus.PENDING)
    decided_by: int | None = Field(default=None)
    decided_at: NaiveDatetime | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    expires_at: NaiveDatetime | None = Field(default=None)
