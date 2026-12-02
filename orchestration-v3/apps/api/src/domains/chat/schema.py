"""chat 도메인 DTO (ADR-0008)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from src.domains.chat.model import ChatAttachment, ChatMessage, ChatSession

# 지원 첨부 타입 — 이미지는 비전(ADR-0014), 단순 텍스트는 인라인 디코드,
# 문서(PDF·Office)는 engine/extraction으로 본문 추출(ADR-0016).
SUPPORTED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp"}
SUPPORTED_TEXT_TYPES = {"text/plain", "text/markdown", "text/csv", "application/json"}
SUPPORTED_DOC_TYPES = {
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",  # docx
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",  # xlsx
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",  # pptx
}
ALL_SUPPORTED_TYPES = SUPPORTED_IMAGE_TYPES | SUPPORTED_TEXT_TYPES | SUPPORTED_DOC_TYPES
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10MB


class FileAttachment(BaseModel):
    """실시간 전송용 첨부 (base64)."""

    filename: str
    content_type: str
    data: str  # base64


class AttachmentMeta(BaseModel):
    """이력 조회용 첨부 메타 (바이트 미포함)."""

    id: int
    filename: str
    content_type: str
    file_size: int

    @classmethod
    def from_model(cls, a: ChatAttachment) -> "AttachmentMeta":
        return cls(id=a.id, filename=a.filename, content_type=a.content_type, file_size=a.file_size)


class SessionCreateRequest(BaseModel):
    title: str | None = None
    # 선택: 소속 프로젝트 — 지정 시 project.instructions·지식이 대화에 자동 주입 (ADR-0021).
    project_id: str | None = None
    # 선택: 소속 어시스턴트 — 지정 시 프롬프트·모델·지식·도구가 강제된다(한정 이용, ADR-0033 §5).
    # project_id와 상호 배타. 발행됨 ∧ grant 매칭이 아니면 404.
    assistant_id: str | None = None


class SessionRenameRequest(BaseModel):
    title: str = Field(min_length=1)


class SessionResponse(BaseModel):
    id: int
    title: str
    project_id: str | None = None
    assistant_id: str | None = None

    @classmethod
    def from_model(cls, s: ChatSession) -> "SessionResponse":
        return cls(
            id=s.id, title=s.title, project_id=s.project_id, assistant_id=s.assistant_id
        )


class MessageResponse(BaseModel):
    id: int
    role: str
    content: str
    tool_calls: list[dict[str, Any]] | None = None
    status: str = "complete"  # "complete" | "aborted" (중단된 부분 응답 — ADR-0025 §5)
    attachments: list[AttachmentMeta] | None = None

    @classmethod
    def from_model(
        cls, m: ChatMessage, attachments: list[ChatAttachment] | None = None
    ) -> "MessageResponse":
        return cls(
            id=m.id,
            role=m.role,
            content=m.content,
            tool_calls=m.tool_calls,
            status=getattr(m, "status", "complete"),
            attachments=[AttachmentMeta.from_model(a) for a in attachments] if attachments else None,
        )


class MessageRequest(BaseModel):
    content: str = Field(min_length=1)
    # 선택: 이 요청에 사용할 chat 리소스(미지정 시 기본 모델) — ADR-0011 §4.
    llm_resource_id: int | None = None
    # 선택: 지식베이스 그룹 — 지정 시 검색 컨텍스트를 사전 주입 (ADR-0012 §1).
    rag_group: str | None = None
    # 선택: 첨부 파일 (base64, 이미지는 비전) — ADR-0014.
    files: list[FileAttachment] | None = None
    # 선택: 활성 스킬(지침 프리셋) id — system prompt에 본문 합성 (ADR-0024).
    skill_ids: list[str] | None = None


class RegenerateRequest(BaseModel):
    """마지막 답변 재생성 (ADR-0020). 선택적으로 재생성 시 모델 변경."""

    llm_resource_id: int | None = None


class ApprovalDecision(BaseModel):
    tool_call_id: str
    approved: bool
    # allow_edit 도구에 한해 수정된 인자(선택).
    args: dict[str, Any] | None = None


class ApprovalResumeRequest(BaseModel):
    group_key: str
    decisions: list[ApprovalDecision] = Field(min_length=1)


class ClarifyAnswer(BaseModel):
    """되묻기 응답 (ADR-0025 §4). 자유 입력(text) 또는 보기 선택(value) — 적어도 하나."""

    text: str | None = None
    value: str | None = None


class ClarifyResumeRequest(BaseModel):
    """ask_user 되묻기에 대한 사용자 응답으로 그래프 재개 (ADR-0025 §4)."""

    tool_call_id: str
    answer: ClarifyAnswer


class ChatHistoryItem(BaseModel):
    """관리자 대화 이력 한 줄 — user 메시지(질문)와 뒤이은 assistant 메시지(답변)를 짝지은 뷰.

    `id`는 user 메시지 id(첨부가 매달리는 행 — ADR-0014). 상세 조회·첨부 매핑의 키.
    """

    id: int
    session_id: int
    user_email: str
    question: str
    answer: str
    created_at: datetime
    session_name: str | None = None
    attachments: list[AttachmentMeta] = Field(default_factory=list)


class ChatHistoryListResponse(BaseModel):
    items: list[ChatHistoryItem]
    total: int
