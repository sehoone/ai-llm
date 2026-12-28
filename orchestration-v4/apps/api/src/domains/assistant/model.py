"""assistant 도메인 테이블 (ADR-0033). schema: llmonl.

어시스턴트는 admin 저작 독립 챗 서비스다 — 능력 원시(skill·connector·rag·llm_resource)를
**참조·합성**할 뿐 재구현하지 않는다(AI 연산 없음, ADR-0005 경계). 가시성은 어시스턴트 컬럼이
아니라 범용 `resource_grant`(resource_type='assistant')로 정의한다.

- `assistant`: 카탈로그 엔트리. draft→published→deprecated. category_id는 plugin_category 재사용(참조).
- `assistant_item`: 번들 구성 — 참조하는 원시(connector/skill/tool_policy). plugin_item과 동형.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import NaiveDatetime
from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


def _uuid() -> str:
    return str(uuid.uuid4())


class Assistant(SQLModel, table=True):
    __tablename__ = "assistant"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    category_id: str | None = Field(default=None, index=True)  # → plugin_category.id (FK 없음)
    name: str
    description: str | None = Field(default=None)
    icon: str = Field(default="bot")
    color: str = Field(default="#6366f1")
    instructions: str = Field(default="")  # 시스템 프롬프트(인라인)
    llm_resource_id: int | None = Field(default=None)  # 강제 모델 (nullable → chat 기본 폴백)
    rag_group_id: str | None = Field(default=None)  # 강제 지식 그룹 (ADR-0039 — rag_group_config.id)
    status: str = Field(default="draft", index=True)  # draft | published | deprecated
    sort_order: int = Field(default=0)
    author_id: int | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class AssistantItem(SQLModel, table=True):
    __tablename__ = "assistant_item"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    assistant_id: str = Field(index=True)
    item_type: str  # connector | skill | tool_policy
    ref_id: str | None = Field(default=None)  # connector/skill id (tool_policy면 None)
    config: dict = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    sort: int = Field(default=0)
