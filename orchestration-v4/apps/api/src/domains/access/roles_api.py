"""역할·권한 라우터 (ADR-0037 §B5·§I1). 응답은 `ApiResponse[T]`.

- `/api/v1/roles`      : 테넌트 커스텀 역할 CRUD + capability 편집 (require 'role:manage')
- `/api/v1/roles/assign`: 사용자 역할 배정 (require 'user:manage')
- `/api/v1/permissions`: capability 카탈로그(정적, 매트릭스·선택기 원천)
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.audit import AuditService
from src.domains.access.model import Capability
from src.domains.access.schema import (
    CapabilityResponse,
    PermissionCreateRequest,
    PermissionResponse,
    PermissionUpdateRequest,
    RoleAssignRequest,
    RoleCreateRequest,
    RoleResponse,
    RoleUpdateRequest,
)
from src.domains.access.service import PermissionCatalogService, RoleService
from src.domains.auth.dependencies import get_current_user, require_permission
from src.domains.user.model import User

router = APIRouter()
permissions_router = APIRouter()


@permissions_router.get("", response_model=ApiResponse[list[CapabilityResponse]])
def list_permissions(
    _: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[CapabilityResponse]]:
    """capability 카탈로그(DB, 내장+커스텀) — 역할·메뉴 편집기 매트릭스 원천(동적 권한 §B1)."""
    rows = PermissionCatalogService(session).list_all()
    return ApiResponse.ok(
        [
            CapabilityResponse(
                capability=p.code, group=p.domain_group, scope=p.scope, label=p.label
            )
            for p in rows
        ]
    )


# ── 권한 카탈로그 관리 (동적 권한 §B1) — require 'permission:manage'(플랫폼) ──


@permissions_router.get("/manage", response_model=ApiResponse[list[PermissionResponse]])
def list_permissions_manage(
    _: User = Depends(require_permission(Capability.PERMISSION_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[list[PermissionResponse]]:
    rows = PermissionCatalogService(session).list_all()
    return ApiResponse.ok([PermissionResponse.from_model(p) for p in rows])


@permissions_router.post(
    "/manage", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[PermissionResponse]
)
def create_permission(
    req: PermissionCreateRequest,
    user: User = Depends(require_permission(Capability.PERMISSION_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[PermissionResponse]:
    p = PermissionCatalogService(session).create(req)
    AuditService(session).record(
        action="permission.create", actor_user_id=user.id, target_type="permission",
        target_id=p.code, after={"scope": p.scope, "label": p.label},
    )
    return ApiResponse.ok(PermissionResponse.from_model(p))


@permissions_router.put("/manage/{code}", response_model=ApiResponse[PermissionResponse])
def update_permission(
    code: str,
    req: PermissionUpdateRequest,
    user: User = Depends(require_permission(Capability.PERMISSION_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[PermissionResponse]:
    p = PermissionCatalogService(session).update(code, req)
    AuditService(session).record(
        action="permission.update", actor_user_id=user.id, target_type="permission",
        target_id=code, after=req.model_dump(exclude_unset=True),
    )
    return ApiResponse.ok(PermissionResponse.from_model(p))


@permissions_router.delete("/manage/{code}", response_model=ApiResponse[None])
def delete_permission(
    code: str,
    user: User = Depends(require_permission(Capability.PERMISSION_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    PermissionCatalogService(session).delete(code)
    AuditService(session).record(
        action="permission.delete", actor_user_id=user.id, target_type="permission",
        target_id=code,
    )
    return ApiResponse.ok(None)


@router.get("", response_model=ApiResponse[list[RoleResponse]])
def list_roles(
    _: User = Depends(require_permission(Capability.ROLE_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[list[RoleResponse]]:
    rows = RoleService(session).list_roles()
    return ApiResponse.ok(
        [RoleResponse.from_model(r, capabilities=caps, user_count=n) for r, caps, n in rows]
    )


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[RoleResponse])
def create_role(
    req: RoleCreateRequest,
    user: User = Depends(require_permission(Capability.ROLE_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[RoleResponse]:
    svc = RoleService(session)
    role = svc.create(req)
    AuditService(session).record(
        action="role.create", actor_user_id=user.id, target_type="role", target_id=role.id,
        after={"name": role.name, "capabilities": req.capabilities},
    )
    return ApiResponse.ok(
        RoleResponse.from_model(role, capabilities=svc.repo.permissions(role.id))
    )


@router.put("/assign", response_model=ApiResponse[None])
def assign_role(
    req: RoleAssignRequest,
    user: User = Depends(require_permission(Capability.USER_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    """사용자 역할 배정 (§I2). 정적 경로이므로 `/{role_id}`보다 먼저 선언."""
    RoleService(session).assign_user_role(req.user_id, req.role_id)
    AuditService(session).record(
        action="user.role_change", actor_user_id=user.id, target_type="user",
        target_id=str(req.user_id), after={"role_id": req.role_id},
    )
    return ApiResponse.ok(None)


@router.put("/{role_id}", response_model=ApiResponse[RoleResponse])
def update_role(
    role_id: str,
    req: RoleUpdateRequest,
    user: User = Depends(require_permission(Capability.ROLE_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[RoleResponse]:
    svc = RoleService(session)
    before = svc.repo.permissions(role_id)
    role = svc.update(role_id, req)
    after = svc.repo.permissions(role_id)
    AuditService(session).record(
        action="role.update", actor_user_id=user.id, target_type="role", target_id=role_id,
        before={"capabilities": before}, after={"capabilities": after, "name": role.name},
    )
    return ApiResponse.ok(RoleResponse.from_model(role, capabilities=after))


@router.delete("/{role_id}", response_model=ApiResponse[None])
def delete_role(
    role_id: str,
    user: User = Depends(require_permission(Capability.ROLE_MANAGE)),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    RoleService(session).delete(role_id)
    AuditService(session).record(
        action="role.delete", actor_user_id=user.id, target_type="role", target_id=role_id,
    )
    return ApiResponse.ok(None)
