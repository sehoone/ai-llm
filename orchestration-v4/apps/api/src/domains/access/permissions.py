"""권한 해석 서비스 (ADR-0037 §B4·§F2).

역할(role_id)→capability, SYSADMIN 암묵 전체권, PLATFORM_ADMIN·platform_grant 교차 범위를
해석한다. get_current_user가 요청 1회 조회해 contextvar(core/tenant)에 주입한다.
도메인 책임(ADR-0005: 관계형 영속·인가). AI 연산 없음.
"""

from __future__ import annotations

from sqlmodel import Session, select

from src.core.tenant import PLATFORM_SCOPE_ALL, PLATFORM_SCOPE_NONE
from src.domains.access.model import (
    PLATFORM_CAPABILITIES,
    TENANT_CAPABILITIES,
    TenantRolePermission,
)
from src.domains.access.repository import PermissionRepository
from src.domains.tenant.model import ALL_CAPABILITIES, ALL_TENANTS, PlatformGrant
from src.domains.user.model import User, UserRole

_ALL_CAPS: frozenset[str] = TENANT_CAPABILITIES | PLATFORM_CAPABILITIES


class PermissionService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.perms = PermissionRepository(session)

    def _all_tenant_caps(self) -> frozenset[str]:
        # 내장(enum) ∪ DB의 tenant-scope 커스텀 권한 — SYSADMIN 암묵 전체권이 동적 권한도 포함(§B1 개정).
        return TENANT_CAPABILITIES | frozenset(self.perms.codes_by_scope("tenant"))

    def _all_platform_caps(self) -> frozenset[str]:
        return PLATFORM_CAPABILITIES | frozenset(self.perms.codes_by_scope("platform"))

    def _everything(self) -> frozenset[str]:
        return self._all_tenant_caps() | self._all_platform_caps()

    def effective_capabilities(self, user: User) -> frozenset[str]:
        """사용자의 **소속 테넌트**에서의 유효 capability (§B4).

        PLATFORM_ADMIN→플랫폼 capability, SYSADMIN→테넌트 전체(암묵·동적 포함), 그 외→role_id 권한.
        """
        if user.role == UserRole.PLATFORM_ADMIN:
            return self._all_platform_caps()
        if user.role == UserRole.SYSADMIN:
            return self._all_tenant_caps()
        if user.role_id:
            rows = self.session.exec(
                select(TenantRolePermission.capability).where(
                    TenantRolePermission.role_id == user.role_id
                )
            ).all()
            return frozenset(rows)
        return frozenset()

    def platform_scope(self, user: User) -> object:
        """교차 테넌트 범위 (§F2): NONE | ALL | frozenset[tenant_id]."""
        if user.role == UserRole.PLATFORM_ADMIN:
            return PLATFORM_SCOPE_ALL
        rows = self.session.exec(
            select(PlatformGrant.tenant_scope).where(PlatformGrant.user_id == user.id)
        ).all()
        if not rows:
            return PLATFORM_SCOPE_NONE
        if ALL_TENANTS in rows:
            return PLATFORM_SCOPE_ALL
        return frozenset(rows)

    def platform_capabilities_for(self, user: User, target_tenant_id: str) -> frozenset[str]:
        """교차 주체가 **대상 테넌트**에서 갖는 capability (§F2)."""
        if user.role == UserRole.PLATFORM_ADMIN:
            return self._everything()
        rows = self.session.exec(
            select(PlatformGrant.tenant_scope, PlatformGrant.capability).where(
                PlatformGrant.user_id == user.id
            )
        ).all()
        caps: set[str] = set()
        for scope, capability in rows:
            if scope in (ALL_TENANTS, target_tenant_id):
                if capability == ALL_CAPABILITIES:
                    return self._everything()
                caps.add(capability)
        return frozenset(caps)
