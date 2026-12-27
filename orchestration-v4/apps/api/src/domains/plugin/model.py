"""plugin 도메인 테이블 (ADR-0030). schema: llmonl.

플러그인은 능력 원시(connector·skill·rag·tool_policy)를 **참조·합성하는 설치형 번들**이다 —
원시를 재구현하지 않는다. 따라서 AI 연산은 없고(ADR-0005 경계) 도메인은
패키징·배포·거버넌스만 소유한다. FK 없음(connector/skill/project 관례) — 연쇄 정리는
repository가 수행한다.

- `plugin_category`: 관리형 분류. 마켓플레이스를 섹션 그룹핑(claude.ai/plugins 패리티).
- `plugin`: 카탈로그 엔트리(admin 저작). draft→published→deprecated 라이프사이클.
- `plugin_item`: 번들 구성 — 플러그인이 참조하는 원시(connector/skill/rag/tool_policy).
- `plugin_installation`: 사용자 설치(다대다). enabled 토글.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import NaiveDatetime
from sqlalchemy import JSON, Column
from sqlmodel import Field, SQLModel


def _uuid() -> str:
    return str(uuid.uuid4())


class PluginCategory(SQLModel, table=True):
    __tablename__ = "plugin_category"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    slug: str = Field(index=True)
    name: str
    description: str | None = Field(default=None)
    icon: str = Field(default="puzzle")
    sort_order: int = Field(default=0)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class Plugin(SQLModel, table=True):
    __tablename__ = "plugin"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    category_id: str | None = Field(default=None, index=True)  # → plugin_category.id (nullable)
    name: str
    description: str | None = Field(default=None)
    icon: str = Field(default="puzzle")
    color: str = Field(default="#6366f1")
    version: str = Field(default="0.1.0")
    status: str = Field(default="draft", index=True)  # draft | published | deprecated
    visibility: str = Field(default="all")  # all | role:<name> (역할별 가시성)
    sort_order: int = Field(default=0)
    author_id: int | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class PluginItem(SQLModel, table=True):
    __tablename__ = "plugin_item"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    plugin_id: str = Field(index=True)
    item_type: str  # connector | skill | rag | tool_policy
    ref_id: str | None = Field(default=None)  # 참조 원시 id (tool_policy면 None)
    config: dict = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    sort: int = Field(default=0)


class PluginInstallation(SQLModel, table=True):
    __tablename__ = "plugin_installation"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    plugin_id: str = Field(index=True)
    user_id: int = Field(index=True)
    enabled: bool = Field(default=True)
    installed_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)
