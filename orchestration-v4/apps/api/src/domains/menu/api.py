"""menu 라우터 (ADR-0037 §H). 응답은 ApiResponse[T].

- GET  /api/v1/menus        : 현재 사용자 리졸브 트리(인증만 — capability로 필터)
- 관리 CRUD (/manage)       : require 'menu:manage'
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.audit import AuditService
from src.domains.access.model import Capability
from src.domains.auth.dependencies import get_current_user, require_permission
from src.domains.menu.schema import (
    MenuCreateRequest,
    MenuNode,
    MenuResponse,
    MenuUpdateRequest,
)
from src.domains.menu.service import MenuService
from src.domains.user.model import User

router = APIRouter()


@router.get("", response_model=ApiResponse[list[MenuNode]])
def get_menus(
    _: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[MenuNode]]:
    """현재 사용자에게 보이는 메뉴 트리 — 프론트 사이드바 원천(§H2·§G2)."""
    return ApiResponse.ok(MenuService(session).resolved_tree())


@router.get("/manage", response_model=ApiResponse[list[MenuResponse]])
def list_menus(
    _: User = Depends(require_permission(Capability.MENU_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[list[MenuResponse]]:
    return ApiResponse.ok([MenuResponse.from_model(m) for m in MenuService(session).list_all()])


@router.post("/manage", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[MenuResponse])
def create_menu(
    req: MenuCreateRequest,
    user: User = Depends(require_permission(Capability.MENU_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[MenuResponse]:
    m = MenuService(session).create(req)
    AuditService(session).record(
        action="menu.create", actor_user_id=user.id, target_type="menu", target_id=m.id,
        after={"title": m.title, "path": m.path},
    )
    return ApiResponse.ok(MenuResponse.from_model(m))


@router.put("/manage/{menu_id}", response_model=ApiResponse[MenuResponse])
def update_menu(
    menu_id: str,
    req: MenuUpdateRequest,
    user: User = Depends(require_permission(Capability.MENU_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[MenuResponse]:
    m = MenuService(session).update(menu_id, req)
    AuditService(session).record(
        action="menu.update", actor_user_id=user.id, target_type="menu", target_id=menu_id,
        after=req.model_dump(exclude_unset=True),
    )
    return ApiResponse.ok(MenuResponse.from_model(m))


@router.delete("/manage/{menu_id}", response_model=ApiResponse[None])
def delete_menu(
    menu_id: str,
    user: User = Depends(require_permission(Capability.MENU_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    MenuService(session).delete(menu_id)
    AuditService(session).record(
        action="menu.delete", actor_user_id=user.id, target_type="menu", target_id=menu_id,
    )
    return ApiResponse.ok(None)
