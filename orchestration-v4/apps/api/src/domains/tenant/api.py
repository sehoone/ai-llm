"""tenant·platform 라우터 (ADR-0037 §A6·§F3). 응답은 ApiResponse[T].

- `/api/v1/tenants`        : 테넌트 CRUD·소프트삭제·초기 SYSADMIN 프로비저닝 (require 'tenant:manage')
- `/api/v1/platform/grants`: 교차 테넌트 위임 저작 (require 'tenant:provision')
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.audit import AuditService
from src.domains.access.model import Capability
from src.domains.auth.dependencies import require_permission
from src.domains.tenant.schema import (
    PlatformGrantResponse,
    PlatformGrantsSetRequest,
    ProvisionAdminRequest,
    TenantBrandingResponse,
    TenantCreateRequest,
    TenantListResponse,
    TenantResponse,
    TenantUpdateRequest,
)
from src.domains.tenant.service import PlatformGrantService, TenantService
from src.domains.user.model import User
from src.domains.user.schema import UserResponse

router = APIRouter()
platform_router = APIRouter()
public_router = APIRouter()


# ── 공개 브랜딩 (ADR-0037 §A3) — 미인증. 로그인 페이지가 path로 회사명 조회 ──
@public_router.get("/by-path/{path}", response_model=ApiResponse[TenantBrandingResponse])
def tenant_branding(
    path: str,
    session: Session = Depends(get_session),
) -> ApiResponse[TenantBrandingResponse]:
    tenant = TenantService(session).get_active_by_path(path)
    if tenant is None:
        raise HTTPException(status_code=404, detail="테넌트를 찾을 수 없습니다.")
    return ApiResponse.ok(TenantBrandingResponse.from_model(tenant))


@router.get("", response_model=ApiResponse[TenantListResponse])
def list_tenants(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    q: str | None = Query(default=None, max_length=200),
    status: str | None = Query(default=None, pattern="^(active|suspended)$"),
    _: User = Depends(require_permission(Capability.TENANT_READ)),
    session: Session = Depends(get_session),
) -> ApiResponse[TenantListResponse]:
    """관리 테이블용 — 서버 페이지네이션 + 이름·주소 검색 + 상태 필터."""
    rows, total = TenantService(session).list_page(limit=limit, offset=offset, q=q, status=status)
    return ApiResponse.ok(
        TenantListResponse(items=[TenantResponse.from_model(t) for t in rows], total=total)
    )


@router.get("/options", response_model=ApiResponse[list[TenantResponse]])
def list_tenant_options(
    _: User = Depends(require_permission(Capability.TENANT_READ)),
    session: Session = Depends(get_session),
) -> ApiResponse[list[TenantResponse]]:
    """셀렉터용(테넌트 전환기·교차위임 picker) — 활성 테넌트 전체(최소 필드). 페이지네이션 없음."""
    rows = TenantService(session).list_tenants()
    return ApiResponse.ok([TenantResponse.from_model(t) for t in rows])


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[TenantResponse])
def create_tenant(
    req: TenantCreateRequest,
    user: User = Depends(require_permission(Capability.TENANT_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[TenantResponse]:
    tenant = TenantService(session).create(req)
    AuditService(session).record(
        action="tenant.create", actor_user_id=user.id, target_type="tenant",
        target_id=tenant.id, after={"slug": tenant.slug, "name": tenant.name}, tenant_id=tenant.id,
    )
    return ApiResponse.ok(TenantResponse.from_model(tenant))


@router.put("/{tenant_id}", response_model=ApiResponse[TenantResponse])
def update_tenant(
    tenant_id: str,
    req: TenantUpdateRequest,
    user: User = Depends(require_permission(Capability.TENANT_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[TenantResponse]:
    tenant = TenantService(session).update(tenant_id, req)
    AuditService(session).record(
        action="tenant.update", actor_user_id=user.id, target_type="tenant",
        target_id=tenant_id, after=req.model_dump(exclude_none=True), tenant_id=tenant_id,
    )
    return ApiResponse.ok(TenantResponse.from_model(tenant))


@router.delete("/{tenant_id}", response_model=ApiResponse[None])
def delete_tenant(
    tenant_id: str,
    user: User = Depends(require_permission(Capability.TENANT_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    TenantService(session).soft_delete(tenant_id)
    AuditService(session).record(
        action="tenant.delete", actor_user_id=user.id, target_type="tenant",
        target_id=tenant_id, tenant_id=tenant_id,
    )
    return ApiResponse.ok(None)


@router.post(
    "/{tenant_id}/admins",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiResponse[UserResponse],
)
def provision_admin(
    tenant_id: str,
    req: ProvisionAdminRequest,
    user: User = Depends(require_permission(Capability.TENANT_PROVISION)),
    session: Session = Depends(get_session),
) -> ApiResponse[UserResponse]:
    created = TenantService(session).provision_admin(tenant_id, req)
    AuditService(session).record(
        action="tenant.provision_admin", actor_user_id=user.id, target_type="user",
        target_id=str(created.id), tenant_id=tenant_id, after={"username": created.username},
    )
    return ApiResponse.ok(UserResponse.model_validate(created))


# ── 교차 테넌트 위임 (§F3) ──


@platform_router.get("/grants", response_model=ApiResponse[list[PlatformGrantResponse]])
def list_platform_grants(
    user_id: int,
    _: User = Depends(require_permission(Capability.TENANT_PROVISION)),
    session: Session = Depends(get_session),
) -> ApiResponse[list[PlatformGrantResponse]]:
    rows = PlatformGrantService(session).list_for_user(user_id)
    return ApiResponse.ok([PlatformGrantResponse.from_model(g) for g in rows])


@platform_router.put("/grants/{user_id}", response_model=ApiResponse[list[PlatformGrantResponse]])
def set_platform_grants(
    user_id: int,
    req: PlatformGrantsSetRequest,
    actor: User = Depends(require_permission(Capability.TENANT_PROVISION)),
    session: Session = Depends(get_session),
) -> ApiResponse[list[PlatformGrantResponse]]:
    # 권한 상승 방지(§F3·Consequences): 자기 자신의 교차 범위 확대 금지.
    if user_id == actor.id:
        raise HTTPException(status_code=403, detail="자신의 교차 위임은 변경할 수 없습니다.")
    rows = PlatformGrantService(session).set_for_user(user_id, req.grants)
    AuditService(session).record(
        action="platform_grant.set", actor_user_id=actor.id, target_type="user",
        target_id=str(user_id),
        after={"grants": [{"scope": g.tenant_scope, "cap": g.capability} for g in rows]},
    )
    return ApiResponse.ok([PlatformGrantResponse.from_model(g) for g in rows])
