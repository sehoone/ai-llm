"""access 도메인 영속 계층 (ADR-0034·0037). group·멤버십·grant·역할 CRUD (llmonl).

모든 조회·쓰기는 현재 테넌트로 스코프된다(ADR-0037 §A4) — 그룹·grant·역할이 테넌트를 넘지
않도록(wildcard/role/all/group 매칭 누수 차단).
"""

from __future__ import annotations

from sqlmodel import Session, select

from src.core.tenant import current_tenant_id
from src.domains.access.model import (
    ALL_RESOURCES,
    AccessLevel,
    Permission,
    ResourceGrant,
    TenantRole,
    TenantRolePermission,
    UserGroup,
    UserGroupMember,
)


class GroupRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def create(self, g: UserGroup) -> UserGroup:
        g.tenant_id = current_tenant_id()
        self.session.add(g)
        self.session.commit()
        self.session.refresh(g)
        return g

    def get(self, group_id: str) -> UserGroup | None:
        g = self.session.get(UserGroup, group_id)
        if g is None or g.tenant_id != current_tenant_id():
            return None
        return g

    def list_all(self) -> list[UserGroup]:
        return list(
            self.session.exec(
                select(UserGroup)
                .where(UserGroup.tenant_id == current_tenant_id())
                .order_by(UserGroup.created_at.desc())
            ).all()
        )

    def save(self, g: UserGroup) -> UserGroup:
        self.session.add(g)
        self.session.commit()
        self.session.refresh(g)
        return g

    def delete(self, g: UserGroup) -> None:
        self.session.delete(g)
        self.session.commit()

    # ── membership (테넌트 스코프) ──

    def members(self, group_id: str) -> list[UserGroupMember]:
        return list(
            self.session.exec(
                select(UserGroupMember).where(
                    UserGroupMember.group_id == group_id,
                    UserGroupMember.tenant_id == current_tenant_id(),
                )
            ).all()
        )

    def member_count(self, group_id: str) -> int:
        return len(self.members(group_id))

    def group_ids_for_user(self, user_id: int) -> list[str]:
        return list(
            self.session.exec(
                select(UserGroupMember.group_id).where(
                    UserGroupMember.user_id == user_id,
                    UserGroupMember.tenant_id == current_tenant_id(),
                )
            ).all()
        )

    def set_members(self, group_id: str, user_ids: list[int]) -> None:
        """그룹 멤버를 user_ids로 교체(기존 전부 제거 후 삽입). 테넌트 스탬프."""
        tenant_id = current_tenant_id()
        for m in self.members(group_id):
            self.session.delete(m)
        for uid in dict.fromkeys(user_ids):  # 중복 제거, 순서 유지
            self.session.add(UserGroupMember(tenant_id=tenant_id, group_id=group_id, user_id=uid))
        self.session.commit()


class GrantRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def for_resource(self, resource_type: str, resource_id: str) -> list[ResourceGrant]:
        return list(
            self.session.exec(
                select(ResourceGrant).where(
                    ResourceGrant.tenant_id == current_tenant_id(),
                    ResourceGrant.resource_type == resource_type,
                    ResourceGrant.resource_id == resource_id,
                )
            ).all()
        )

    def matching_resource_ids(
        self,
        resource_type: str,
        *,
        user_role: str,
        user_id: int,
        group_ids: list[str],
    ) -> set[str]:
        """주체 신원에 매칭되는 grant가 있는 resource_id 집합 (목록 필터용, 테넌트 스코프)."""
        rows = self.session.exec(
            select(
                ResourceGrant.resource_id, ResourceGrant.subject_type, ResourceGrant.subject_id
            ).where(
                ResourceGrant.tenant_id == current_tenant_id(),
                ResourceGrant.resource_type == resource_type,
            )
        ).all()
        groups = set(group_ids)
        out: set[str] = set()
        for resource_id, subject_type, subject_id in rows:
            if resource_id == "*":
                continue  # wildcard(전체접근)은 access_scope가 처리
            if _subject_matches(subject_type, subject_id, user_role, user_id, groups):
                out.add(resource_id)
        return out

    def best_level_for(
        self,
        resource_type: str,
        resource_id: str,
        *,
        user_role: str,
        user_id: int,
        group_ids: list[str],
    ) -> str | None:
        """사용자 신원에 매칭되는 (rt, rid) 최고 접근 레벨 — wildcard('*') 포함. edit>view>None.

        단건 레벨 가드(§C2)용. 개별 grant와 전체접근 wildcard grant를 함께 보고 가장 높은 레벨을 돌려준다.
        """
        groups = set(group_ids)
        rows = self.session.exec(
            select(
                ResourceGrant.subject_type,
                ResourceGrant.subject_id,
                ResourceGrant.access_level,
            ).where(
                ResourceGrant.tenant_id == current_tenant_id(),
                ResourceGrant.resource_type == resource_type,
                ResourceGrant.resource_id.in_([resource_id, ALL_RESOURCES]),
            )
        ).all()
        best: str | None = None
        for subject_type, subject_id, level in rows:
            if _subject_matches(subject_type, subject_id, user_role, user_id, groups):
                if level == AccessLevel.EDIT:
                    return AccessLevel.EDIT
                best = AccessLevel.VIEW
        return best

    def replace_for_resource(
        self, resource_type: str, resource_id: str, grants: list[ResourceGrant]
    ) -> None:
        tenant_id = current_tenant_id()
        for existing in self.for_resource(resource_type, resource_id):
            self.session.delete(existing)
        for g in grants:
            g.tenant_id = tenant_id
            self.session.add(g)
        self.session.commit()

    def purge(self, resource_type: str, resource_id: str) -> None:
        for existing in self.for_resource(resource_type, resource_id):
            self.session.delete(existing)
        self.session.commit()

    def purge_subject(self, subject_type: str, subject_id: str) -> None:
        rows = self.session.exec(
            select(ResourceGrant).where(
                ResourceGrant.tenant_id == current_tenant_id(),
                ResourceGrant.subject_type == subject_type,
                ResourceGrant.subject_id == subject_id,
            )
        ).all()
        for r in rows:
            self.session.delete(r)
        self.session.commit()


class RoleRepository:
    """테넌트 역할·권한 (ADR-0037 §B2). 현재 테넌트로 스코프."""

    def __init__(self, session: Session) -> None:
        self.session = session

    def list_roles(self) -> list[TenantRole]:
        return list(
            self.session.exec(
                select(TenantRole)
                .where(TenantRole.tenant_id == current_tenant_id())
                .order_by(TenantRole.is_builtin.desc(), TenantRole.name)
            ).all()
        )

    def get(self, role_id: str) -> TenantRole | None:
        r = self.session.get(TenantRole, role_id)
        if r is None or r.tenant_id != current_tenant_id():
            return None
        return r

    def get_by_slug(self, slug: str) -> TenantRole | None:
        return self.session.exec(
            select(TenantRole).where(
                TenantRole.tenant_id == current_tenant_id(), TenantRole.slug == slug
            )
        ).first()

    def save(self, r: TenantRole) -> TenantRole:
        self.session.add(r)
        self.session.commit()
        self.session.refresh(r)
        return r

    def delete(self, r: TenantRole) -> None:
        self.session.delete(r)
        self.session.commit()

    def permissions(self, role_id: str) -> list[str]:
        return list(
            self.session.exec(
                select(TenantRolePermission.capability).where(
                    TenantRolePermission.role_id == role_id
                )
            ).all()
        )

    def set_permissions(self, role_id: str, capabilities: list[str]) -> None:
        """역할 capability 교체. 테넌트 스탬프."""
        tenant_id = current_tenant_id()
        existing = self.session.exec(
            select(TenantRolePermission).where(TenantRolePermission.role_id == role_id)
        ).all()
        for e in existing:
            self.session.delete(e)
        for cap in dict.fromkeys(capabilities):
            self.session.add(
                TenantRolePermission(role_id=role_id, capability=cap, tenant_id=tenant_id)
            )
        self.session.commit()

    def count_users(self, role_id: str) -> int:
        from src.domains.user.model import User

        return len(
            self.session.exec(select(User.id).where(User.role_id == role_id)).all()
        )


class PermissionRepository:
    """동적 권한 카탈로그 (§B1 개정). 플랫폼 공용 — 테넌트 스코프 아님."""

    def __init__(self, session: Session) -> None:
        self.session = session

    def list_all(self) -> list[Permission]:
        return list(
            self.session.exec(
                select(Permission).order_by(
                    Permission.scope, Permission.sort_order, Permission.code
                )
            ).all()
        )

    def get(self, code: str) -> Permission | None:
        return self.session.get(Permission, code)

    def codes_by_scope(self, scope: str) -> set[str]:
        return set(
            self.session.exec(select(Permission.code).where(Permission.scope == scope)).all()
        )

    def save(self, p: Permission) -> Permission:
        self.session.add(p)
        self.session.commit()
        self.session.refresh(p)
        return p

    def delete(self, p: Permission) -> None:
        self.session.delete(p)
        self.session.commit()


def _subject_matches(
    subject_type: str,
    subject_id: str | None,
    user_role: str,
    user_id: int,
    group_ids: set[str],
) -> bool:
    if subject_type == "all":
        return True
    if subject_type == "role":
        return subject_id == user_role
    if subject_type == "user":
        return subject_id == str(user_id)
    if subject_type == "group":
        return subject_id in group_ids
    return False
