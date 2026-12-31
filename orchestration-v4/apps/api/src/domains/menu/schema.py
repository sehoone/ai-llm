"""menu 도메인 DTO (ADR-0037 §H). 응답은 라우터에서 ApiResponse[T]."""

from __future__ import annotations

from pydantic import BaseModel, Field

from src.domains.menu.model import Menu


class MenuNode(BaseModel):
    """GET /menus 리졸브 트리 노드 (capability 필터 후)."""

    id: str
    title: str
    description: str | None = None
    path: str | None = None
    icon: str | None = None
    children: list[MenuNode] = Field(default_factory=list)


class MenuResponse(BaseModel):
    """관리 화면용 flat 표현 (§H3)."""

    id: str
    parent_id: str | None
    title: str
    description: str | None
    path: str | None
    icon: str | None
    sort_order: int
    required_capability: str | None
    is_system: bool
    enabled: bool

    @classmethod
    def from_model(cls, m: Menu) -> MenuResponse:
        return cls(
            id=m.id, parent_id=m.parent_id, title=m.title, description=m.description,
            path=m.path, icon=m.icon, sort_order=m.sort_order,
            required_capability=m.required_capability,
            is_system=m.is_system, enabled=m.enabled,
        )


class MenuCreateRequest(BaseModel):
    parent_id: str | None = None
    title: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=300)
    path: str | None = Field(default=None, max_length=200)
    icon: str | None = Field(default=None, max_length=50)
    sort_order: int = 0
    required_capability: str | None = None
    enabled: bool = True


class MenuUpdateRequest(BaseModel):
    parent_id: str | None = None
    title: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=300)
    path: str | None = Field(default=None, max_length=200)
    icon: str | None = Field(default=None, max_length=50)
    sort_order: int | None = None
    required_capability: str | None = None
    enabled: bool | None = None
