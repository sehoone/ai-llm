"""tenant 도메인 서비스 (ADR-0037 §A6·§F). 플랫폼 운영 — PLATFORM_ADMIN/교차 위임.

신규 테넌트 생성 시 builtin 역할(sysadmin/manager/user)을 함께 시딩한다(init.sql 시드와 동형).
삭제는 소프트(§A6). 역할·사용자 생성은 **대상 테넌트 id를 명시**(현재 컨텍스트 아님).
"""

from __future__ import annotations

import re

from fastapi import HTTPException
from sqlmodel import Session

from src.core.security import hash_password
from src.core.tenant import SYSTEM_TENANT_SLUG
from src.domains.access.model import Capability, TenantRole, TenantRolePermission
from src.domains.tenant.model import RESERVED_TENANT_PATHS, PlatformGrant, Tenant
from src.domains.tenant.repository import PlatformGrantRepository, TenantRepository
from src.domains.tenant.schema import (
    PlatformGrantInput,
    ProvisionAdminRequest,
    TenantCreateRequest,
    TenantUpdateRequest,
)
from src.domains.user.model import User, UserRole
from src.domains.user.repository import UserRepository

_BUILTIN_ROLES = [("sysadmin", "System Admin"), ("manager", "Manager"), ("user", "User")]
_MANAGER_DEFAULT_CAPS = [
    Capability.ASSISTANT_AUTHOR,
    Capability.RAG_MANAGE,
    Capability.SKILL_MANAGE,
]
_VALID_CAPS = {c.value for c in Capability}
_PATH_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")


class TenantService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = TenantRepository(session)

    def list_tenants(self) -> list[Tenant]:
        return self.repo.list_all()

    def list_page(
        self, *, limit: int, offset: int, q: str | None = None, status: str | None = None
    ) -> tuple[list[Tenant], int]:
        return self.repo.list_page(limit=limit, offset=offset, q=q, status=status)

    def get(self, tenant_id: str) -> Tenant:
        t = self.repo.get(tenant_id)
        if t is None:
            raise HTTPException(status_code=404, detail="Tenant not found")
        return t

    def get_active_by_path(self, path: str) -> Tenant | None:
        """공개 브랜딩 조회 (§A3) — active 테넌트만. 없으면 None(라우터가 404)."""
        t = self.repo.get_by_path(path)
        return t if t is not None and t.is_active else None

    def _validate_path(self, path: str, *, exclude_id: str | None = None) -> None:
        """path 형식·예약어·중복 검증 (§A3). 빈 값은 호출 전에 걸러진다."""
        if not _PATH_RE.match(path) or len(path) < 2:
            raise HTTPException(status_code=400, detail="올바르지 않은 path 형식입니다.")
        if path in RESERVED_TENANT_PATHS:
            raise HTTPException(status_code=400, detail="예약된 path입니다.")
        existing = self.repo.get_by_path(path)
        if existing is not None and existing.id != exclude_id:
            raise HTTPException(status_code=409, detail="이미 사용 중인 path입니다.")

    def create(self, req: TenantCreateRequest) -> Tenant:
        # 일반 테넌트는 slug 없음(NULL) — 참조는 id, 주소는 path. slug는 시스템/기본 테넌트 전용(§A1).
        # API로 slug를 명시한 경우에만 예약어·중복 검증(일반 경로는 UI에서 slug를 보내지 않는다).
        slug = req.slug
        if slug is not None:
            if slug == SYSTEM_TENANT_SLUG:
                raise HTTPException(status_code=400, detail="예약된 슬러그입니다.")
            if self.repo.get_by_slug(slug) is not None:
                raise HTTPException(status_code=409, detail="이미 존재하는 테넌트입니다.")
        if req.path:
            self._validate_path(req.path)
        tenant = self.repo.save(Tenant(slug=slug, name=req.name, path=req.path or None))
        self._seed_builtin_roles(tenant.id)
        return tenant

    def _seed_builtin_roles(self, tenant_id: str) -> None:
        manager_id: str | None = None
        for slug, name in _BUILTIN_ROLES:
            role = TenantRole(tenant_id=tenant_id, slug=slug, name=name, is_builtin=True)
            self.session.add(role)
            self.session.flush()  # role.id 확보
            if slug == "manager":
                manager_id = role.id
        if manager_id:
            for cap in _MANAGER_DEFAULT_CAPS:
                self.session.add(
                    TenantRolePermission(role_id=manager_id, capability=cap, tenant_id=tenant_id)
                )
        self.session.commit()

    def update(self, tenant_id: str, req: TenantUpdateRequest) -> Tenant:
        tenant = self.get(tenant_id)
        if req.name is not None:
            tenant.name = req.name
        if req.status is not None:
            tenant.status = req.status
        # path: None=변경 안 함, ""=해제(접근 불가), 그 외=검증 후 설정.
        if req.path is not None:
            if req.path == "":
                tenant.path = None
            else:
                self._validate_path(req.path, exclude_id=tenant.id)
                tenant.path = req.path
        return self.repo.save(tenant)

    def soft_delete(self, tenant_id: str) -> None:
        tenant = self.get(tenant_id)
        if tenant.slug == SYSTEM_TENANT_SLUG:
            raise HTTPException(status_code=400, detail="시스템 테넌트는 삭제할 수 없습니다.")
        self.repo.soft_delete(tenant)

    def provision_admin(self, tenant_id: str, req: ProvisionAdminRequest) -> User:
        tenant = self.get(tenant_id)
        users = UserRepository(self.session)
        if users.get_by_username_in_tenant(tenant.id, req.username) is not None:
            raise HTTPException(status_code=409, detail="이미 사용 중인 아이디입니다.")
        role = self._role_of(tenant.id, "sysadmin")
        user = User(
            tenant_id=tenant.id,
            username=req.username,
            email=req.email,
            hashed_password=hash_password(req.password),
            role=UserRole.SYSADMIN,
            role_id=role.id if role else None,
        )
        return users.save(user)

    def _role_of(self, tenant_id: str, slug: str) -> TenantRole | None:
        from sqlmodel import select

        return self.session.exec(
            select(TenantRole).where(TenantRole.tenant_id == tenant_id, TenantRole.slug == slug)
        ).first()


class PlatformGrantService:
    """교차 테넌트 위임 저작 (§F3). require 'tenant:provision'."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = PlatformGrantRepository(session)

    def list_for_user(self, user_id: int) -> list[PlatformGrant]:
        return self.repo.for_user(user_id)

    def set_for_user(self, user_id: int, grants: list[PlatformGrantInput]) -> list[PlatformGrant]:
        rows: list[PlatformGrant] = []
        seen: set[tuple[str, str]] = set()
        for g in grants:
            if g.capability != "*" and g.capability not in _VALID_CAPS:
                raise HTTPException(status_code=400, detail=f"알 수 없는 권한: {g.capability}")
            key = (g.tenant_scope, g.capability)
            if key in seen:
                continue
            seen.add(key)
            rows.append(
                PlatformGrant(
                    user_id=user_id, tenant_scope=g.tenant_scope, capability=g.capability
                )
            )
        self.repo.replace_for_user(user_id, rows)
        return rows
