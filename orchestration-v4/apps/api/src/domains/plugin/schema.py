"""plugin 도메인 DTO (ADR-0030). 비스트림 응답은 라우터에서 `ApiResponse[T]`로 감싼다.

- category: 관리형 분류. 마켓플레이스 섹션 그룹핑.
- plugin: 카탈로그 엔트리. items(번들 구성)를 함께 상세에 노출.
- installation: 사용자 설치 상태(enabled).
- marketplace: 카테고리 섹션 배열로 그룹핑(sort_order 순, 미분류는 "기타").
"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from src.domains.plugin.model import Plugin, PluginCategory, PluginInstallation, PluginItem

# ── category ──


class CategoryCreateRequest(BaseModel):
    slug: str = Field(min_length=1, max_length=50)
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    icon: str = Field(default="puzzle", max_length=50)
    sort_order: int = 0


class CategoryUpdateRequest(BaseModel):
    slug: str | None = Field(default=None, min_length=1, max_length=50)
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    icon: str | None = Field(default=None, max_length=50)
    sort_order: int | None = None


class CategoryResponse(BaseModel):
    id: str
    slug: str
    name: str
    description: str | None
    icon: str
    sort_order: int

    @classmethod
    def from_model(cls, c: PluginCategory) -> "CategoryResponse":
        return cls(
            id=c.id,
            slug=c.slug,
            name=c.name,
            description=c.description,
            icon=c.icon,
            sort_order=c.sort_order,
        )


# ── plugin item (번들 구성) ──


class PluginItemInput(BaseModel):
    item_type: str = Field(pattern="^(connector|skill|rag|tool_policy)$")
    ref_id: str | None = None
    config: dict = Field(default_factory=dict)
    sort: int = 0


class PluginItemResponse(BaseModel):
    id: str
    item_type: str
    ref_id: str | None
    config: dict
    sort: int

    @classmethod
    def from_model(cls, it: PluginItem) -> "PluginItemResponse":
        return cls(
            id=it.id,
            item_type=it.item_type,
            ref_id=it.ref_id,
            config=it.config,
            sort=it.sort,
        )


# ── plugin ──


class PluginCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=1000)
    category_id: str | None = None
    icon: str = Field(default="puzzle", max_length=50)
    color: str = Field(default="#6366f1", max_length=20)
    version: str = Field(default="0.1.0", max_length=20)
    visibility: str = Field(default="all", max_length=50)
    sort_order: int = 0


class PluginUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=1000)
    category_id: str | None = None
    icon: str | None = Field(default=None, max_length=50)
    color: str | None = Field(default=None, max_length=20)
    version: str | None = Field(default=None, max_length=20)
    status: str | None = Field(default=None, pattern="^(draft|published|deprecated)$")
    visibility: str | None = Field(default=None, max_length=50)
    sort_order: int | None = None


class PluginResponse(BaseModel):
    id: str
    category_id: str | None
    name: str
    description: str | None
    icon: str
    color: str
    version: str
    status: str
    visibility: str
    sort_order: int
    author_id: int | None
    created_at: datetime
    updated_at: datetime | None
    items: list[PluginItemResponse] = Field(default_factory=list)
    installed: bool = False
    install_enabled: bool = False

    @classmethod
    def from_model(
        cls,
        p: Plugin,
        *,
        items: list[PluginItem] | None = None,
        installed: bool = False,
        install_enabled: bool = False,
    ) -> "PluginResponse":
        return cls(
            id=p.id,
            category_id=p.category_id,
            name=p.name,
            description=p.description,
            icon=p.icon,
            color=p.color,
            version=p.version,
            status=p.status,
            visibility=p.visibility,
            sort_order=p.sort_order,
            author_id=p.author_id,
            created_at=p.created_at,
            updated_at=p.updated_at,
            items=[PluginItemResponse.from_model(it) for it in (items or [])],
            installed=installed,
            install_enabled=install_enabled,
        )


# ── marketplace (카테고리 섹션 그룹) ──


class MarketplaceSection(BaseModel):
    category: CategoryResponse | None  # None = 미분류("기타")
    plugins: list[PluginResponse]


# ── installation ──


class InstallationResponse(BaseModel):
    id: str
    plugin_id: str
    enabled: bool
    installed_at: datetime

    @classmethod
    def from_model(cls, i: PluginInstallation) -> "InstallationResponse":
        return cls(id=i.id, plugin_id=i.plugin_id, enabled=i.enabled, installed_at=i.installed_at)


class InstallToggleRequest(BaseModel):
    enabled: bool
