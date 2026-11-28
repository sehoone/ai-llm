"""plugin 도메인 라우터 (ADR-0030) — 저작·거버넌스(admin) + 탐색·설치(portal).

응답은 `ApiResponse[T]`. 저작·발행·삭제는 `require_admin`, 설치·조회는 `get_current_user`.
정적 라우트(/categories·/marketplace·/installed)를 /{id}보다 먼저 선언해 경로 충돌을 피한다.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.auth.dependencies import get_current_user, require_admin
from src.domains.plugin.schema import (
    CategoryCreateRequest,
    CategoryResponse,
    CategoryUpdateRequest,
    InstallationResponse,
    InstallToggleRequest,
    MarketplaceSection,
    PluginCreateRequest,
    PluginItemInput,
    PluginItemResponse,
    PluginResponse,
    PluginUpdateRequest,
)
from src.domains.plugin.service import PluginService
from src.domains.user.model import User

router = APIRouter()


# ── 카테고리 (admin) ──


@router.post(
    "/categories",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiResponse[CategoryResponse],
)
def create_category(
    req: CategoryCreateRequest,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[CategoryResponse]:
    c = PluginService(session).create_category(req)
    return ApiResponse.ok(CategoryResponse.from_model(c))


@router.get("/categories", response_model=ApiResponse[list[CategoryResponse]])
def list_categories(
    _user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[CategoryResponse]]:
    rows = PluginService(session).list_categories()
    return ApiResponse.ok([CategoryResponse.from_model(c) for c in rows])


@router.put("/categories/{category_id}", response_model=ApiResponse[CategoryResponse])
def update_category(
    category_id: str,
    req: CategoryUpdateRequest,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[CategoryResponse]:
    c = PluginService(session).update_category(category_id, req)
    return ApiResponse.ok(CategoryResponse.from_model(c))


@router.delete("/categories/{category_id}", response_model=ApiResponse[None])
def delete_category(
    category_id: str,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    PluginService(session).delete_category(category_id)
    return ApiResponse.ok(None)


# ── 마켓플레이스·설치 (portal) ──


@router.get("/marketplace", response_model=ApiResponse[list[MarketplaceSection]])
def marketplace(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[MarketplaceSection]]:
    svc = PluginService(session)
    installs = {i.plugin_id: i for i in svc.list_installed(user)}
    sections = svc.marketplace(user)
    result: list[MarketplaceSection] = []
    for cat, plugins in sections:
        result.append(
            MarketplaceSection(
                category=CategoryResponse.from_model(cat) if cat is not None else None,
                plugins=[
                    PluginResponse.from_model(
                        p,
                        installed=p.id in installs,
                        install_enabled=p.id in installs and installs[p.id].enabled,
                    )
                    for p in plugins
                ],
            )
        )
    return ApiResponse.ok(result)


@router.get("/installed", response_model=ApiResponse[list[InstallationResponse]])
def list_installed(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[InstallationResponse]]:
    rows = PluginService(session).list_installed(user)
    return ApiResponse.ok([InstallationResponse.from_model(i) for i in rows])


# ── 카탈로그 (admin) ──


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[PluginResponse])
def create_plugin(
    req: PluginCreateRequest,
    admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[PluginResponse]:
    p = PluginService(session).create_plugin(admin, req)
    return ApiResponse.ok(PluginResponse.from_model(p))


@router.get("", response_model=ApiResponse[list[PluginResponse]])
def list_plugins(
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[PluginResponse]]:
    # items를 함께 실어 admin 편집 폼이 기존 번들을 보존하게 한다(비면 저장 시 번들 유실).
    # 관리자 카탈로그는 소규모라 per-row items 조회(N+1) 허용.
    svc = PluginService(session)
    rows = svc.list_plugins()
    return ApiResponse.ok([PluginResponse.from_model(p, items=svc.items_of(p.id)) for p in rows])


@router.get("/{plugin_id}", response_model=ApiResponse[PluginResponse])
def get_plugin(
    plugin_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[PluginResponse]:
    svc = PluginService(session)
    p, items = svc.get_detail(plugin_id, user)
    inst = svc.repo.get_installation(plugin_id, user.id)
    return ApiResponse.ok(
        PluginResponse.from_model(
            p,
            items=items,
            installed=inst is not None,
            install_enabled=inst is not None and inst.enabled,
        )
    )


@router.put("/{plugin_id}", response_model=ApiResponse[PluginResponse])
def update_plugin(
    plugin_id: str,
    req: PluginUpdateRequest,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[PluginResponse]:
    p = PluginService(session).update_plugin(plugin_id, req)
    return ApiResponse.ok(PluginResponse.from_model(p))


@router.delete("/{plugin_id}", response_model=ApiResponse[None])
def delete_plugin(
    plugin_id: str,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    PluginService(session).delete_plugin(plugin_id)
    return ApiResponse.ok(None)


@router.put("/{plugin_id}/items", response_model=ApiResponse[list[PluginItemResponse]])
def set_items(
    plugin_id: str,
    items: list[PluginItemInput],
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[PluginItemResponse]]:
    rows = PluginService(session).set_items(plugin_id, items)
    return ApiResponse.ok([PluginItemResponse.from_model(it) for it in rows])


@router.post("/{plugin_id}/publish", response_model=ApiResponse[PluginResponse])
def publish_plugin(
    plugin_id: str,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[PluginResponse]:
    p = PluginService(session).publish(plugin_id)
    return ApiResponse.ok(PluginResponse.from_model(p))


@router.post(
    "/{plugin_id}/install",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiResponse[InstallationResponse],
)
def install_plugin(
    plugin_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[InstallationResponse]:
    i = PluginService(session).install(plugin_id, user)
    return ApiResponse.ok(InstallationResponse.from_model(i))


@router.delete("/{plugin_id}/install", response_model=ApiResponse[None])
def uninstall_plugin(
    plugin_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    PluginService(session).uninstall(plugin_id, user)
    return ApiResponse.ok(None)


@router.put("/{plugin_id}/install", response_model=ApiResponse[InstallationResponse])
def toggle_install(
    plugin_id: str,
    req: InstallToggleRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[InstallationResponse]:
    i = PluginService(session).toggle(plugin_id, user, req.enabled)
    return ApiResponse.ok(InstallationResponse.from_model(i))
