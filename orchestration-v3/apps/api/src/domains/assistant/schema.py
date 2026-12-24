"""assistant 도메인 DTO (ADR-0033). 응답은 라우터에서 `ApiResponse[T]`로 감싼다."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from src.domains.access.schema import GrantInput
from src.domains.assistant.model import Assistant, AssistantItem

# ── item (번들 구성) ──


class AssistantItemInput(BaseModel):
    # builtin_tool: Responses 호스티드 내장도구(code_interpreter 등 — ADR-0036). ref_id 없음,
    # config={"tool": "code_interpreter"}. azure provider 모델에서만 실제 활성(비-azure는 무시).
    item_type: str = Field(pattern="^(connector|skill|tool_policy|builtin_tool)$")
    ref_id: str | None = None
    config: dict = Field(default_factory=dict)
    sort: int = 0


class AssistantItemResponse(BaseModel):
    id: str
    item_type: str
    ref_id: str | None
    config: dict
    sort: int

    @classmethod
    def from_model(cls, it: AssistantItem) -> "AssistantItemResponse":
        return cls(
            id=it.id, item_type=it.item_type, ref_id=it.ref_id, config=it.config, sort=it.sort
        )


# ── assistant ──


class AssistantCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=1000)
    category_id: str | None = None
    icon: str = Field(default="bot", max_length=50)
    color: str = Field(default="#6366f1", max_length=20)
    instructions: str = Field(default="", max_length=20000)
    llm_resource_id: int | None = None
    rag_group: str | None = None
    sort_order: int = 0


class AssistantUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=1000)
    category_id: str | None = None
    icon: str | None = Field(default=None, max_length=50)
    color: str | None = Field(default=None, max_length=20)
    instructions: str | None = Field(default=None, max_length=20000)
    llm_resource_id: int | None = None
    rag_group: str | None = None
    status: str | None = Field(default=None, pattern="^(draft|published|deprecated)$")
    sort_order: int | None = None


class AssistantResponse(BaseModel):
    """admin 카탈로그 응답 — 전체 저작 필드 노출."""

    id: str
    category_id: str | None
    name: str
    description: str | None
    icon: str
    color: str
    instructions: str
    llm_resource_id: int | None
    rag_group: str | None
    status: str
    sort_order: int
    author_id: int | None
    created_at: datetime
    updated_at: datetime | None
    items: list[AssistantItemResponse] = Field(default_factory=list)

    @classmethod
    def from_model(
        cls, a: Assistant, *, items: list[AssistantItem] | None = None
    ) -> "AssistantResponse":
        return cls(
            id=a.id,
            category_id=a.category_id,
            name=a.name,
            description=a.description,
            icon=a.icon,
            color=a.color,
            instructions=a.instructions,
            llm_resource_id=a.llm_resource_id,
            rag_group=a.rag_group,
            status=a.status,
            sort_order=a.sort_order,
            author_id=a.author_id,
            created_at=a.created_at,
            updated_at=a.updated_at,
            items=[AssistantItemResponse.from_model(it) for it in (items or [])],
        )


class AssistantCatalogItem(BaseModel):
    """portal 카탈로그 응답 — 프롬프트 본문·내부 구성은 비노출(저작 IP 보호)."""

    id: str
    category_id: str | None
    name: str
    description: str | None
    icon: str
    color: str
    sort_order: int

    @classmethod
    def from_model(cls, a: Assistant) -> "AssistantCatalogItem":
        return cls(
            id=a.id,
            category_id=a.category_id,
            name=a.name,
            description=a.description,
            icon=a.icon,
            color=a.color,
            sort_order=a.sort_order,
        )


# grant 설정은 access.GrantsSetRequest를 그대로 쓰되, 어시스턴트 라우터가 받는 래퍼.
class AssistantGrantsSetRequest(BaseModel):
    grants: list[GrantInput] = Field(default_factory=list)
