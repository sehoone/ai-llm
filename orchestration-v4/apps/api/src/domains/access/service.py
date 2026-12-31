"""access 도메인 서비스 (ADR-0034·0040).

- `OrganizationService`: 조직(계층형) CRUD·멤버십(관리자). parent_id 사이클 방지 + cascade 삭제.
- `GrantService`: 리소스 횡단 접근 제어 — 소비 도메인(assistant 등)이 재사용하는 공용 API.
  도메인 책임(ADR-0005): 관계형 영속·인가. AI 연산 없음.
"""

from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException
from sqlmodel import Session, select

from src.domains.access.model import (
    ACCESS_ALL,
    ALL_RESOURCES,
    CAPABILITY_CATALOG,
    PLATFORM_CAPABILITIES,
    AccessLevel,
    Capability,
    Organization,
    Permission,
    ResourceGrant,
    TenantRole,
    TenantRolePermission,
)
from src.domains.access.repository import (
    GrantRepository,
    OrganizationRepository,
    PermissionRepository,
    RoleRepository,
    _subject_matches,
)
from src.domains.access.schema import (
    GrantInput,
    OrganizationCreateRequest,
    OrganizationUpdateRequest,
    PermissionCreateRequest,
    PermissionUpdateRequest,
    RoleCreateRequest,
    RoleUpdateRequest,
)
from src.domains.user.model import User, UserRole

_BUILTIN_SLUGS = {"sysadmin", "manager", "user", "platform_admin"}
# 역할 매트릭스에서 편집 불가(항상 고정)한 builtin — sysadmin=전체 암묵, user=없음.
_LOCKED_CAP_SLUGS = {"sysadmin", "user", "platform_admin"}


def _slugify(name: str) -> str:
    out = "".join(c if c.isalnum() else "-" for c in name.strip().lower())
    while "--" in out:
        out = out.replace("--", "-")
    return out.strip("-") or "role"


class OrganizationService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = OrganizationRepository(session)

    def _validate_parent(self, parent_id: str | None, *, org_id: str | None = None) -> None:
        """parent_id 유효성 — 존재(테넌트 내) + 사이클 방지(자기·후손을 부모로 지정 거부)."""
        if not parent_id:
            return
        if org_id is not None and parent_id == org_id:
            raise HTTPException(status_code=400, detail="자기 자신은 상위가 될 수 없습니다.")
        if self.repo.get(parent_id) is None:
            raise HTTPException(status_code=400, detail="상위 조직을 찾을 수 없습니다.")
        if org_id is not None and parent_id in self.repo.descendant_ids(org_id):
            raise HTTPException(status_code=400, detail="하위 조직은 상위가 될 수 없습니다.")

    def create(self, req: OrganizationCreateRequest) -> Organization:
        self._validate_parent(req.parent_id)
        return self.repo.create(
            Organization(name=req.name, description=req.description, parent_id=req.parent_id)
        )

    def list_orgs(self) -> list[tuple[Organization, int]]:
        return [(g, self.repo.member_count(g.id)) for g in self.repo.list_all()]

    def get(self, org_id: str) -> Organization:
        g = self.repo.get(org_id)
        if g is None:
            raise HTTPException(status_code=404, detail="Organization not found")
        return g

    def update(self, org_id: str, req: OrganizationUpdateRequest) -> Organization:
        g = self.get(org_id)
        data = req.model_dump(exclude_unset=True)
        if "parent_id" in data:
            self._validate_parent(data["parent_id"], org_id=org_id)
        for key, value in data.items():
            setattr(g, key, value)
        return self.repo.save(g)

    def delete(self, org_id: str) -> None:
        """cascade(ADR-0040 §4): 후손 조직 + 각 조직의 멤버십·organization grant 정리."""
        g = self.get(org_id)
        grants = GrantService(self.session)
        for descendant_id in self.repo.descendant_ids(org_id):
            self.repo.set_members(descendant_id, [])
            grants.purge_subject("organization", descendant_id)
            descendant = self.repo.get(descendant_id)
            if descendant is not None:
                self.repo.delete(descendant)
        self.repo.set_members(org_id, [])
        grants.purge_subject("organization", org_id)
        self.repo.delete(g)

    def members(self, org_id: str) -> list[int]:
        self.get(org_id)
        return [m.user_id for m in self.repo.members(org_id)]

    def set_members(self, org_id: str, user_ids: list[int]) -> list[int]:
        self.get(org_id)
        self.repo.set_members(org_id, user_ids)
        return self.members(org_id)


class GrantService:
    """리소스 가시성 공용 서비스 — 소비 도메인이 resource_type으로 위임."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = GrantRepository(session)
        self.orgs = OrganizationRepository(session)

    def access_scope(self, user: User, resource_type: str) -> str | set[str]:
        """사용자의 접근 범위. 전체면 ACCESS_ALL, 아니면 매칭 resource_id 집합.

        - SYSADMIN은 암묵적 전체접근(저작자).
        - (resource_type, '*') wildcard grant가 신원에 매칭되면 전체접근.
        - 그 외는 개별 grant 매칭 id 집합(allow-only, 없으면 빈 집합 = 비노출).
        """
        if user.role.is_admin:
            return ACCESS_ALL
        org_ids = self.orgs.org_ids_for_user(user.id)
        orgs = set(org_ids)
        for g in self.repo.for_resource(resource_type, ALL_RESOURCES):
            if _subject_matches(g.subject_type, g.subject_id, str(user.role), user.id, orgs):
                return ACCESS_ALL
        return self.repo.matching_resource_ids(
            resource_type, user_role=str(user.role), user_id=user.id, org_ids=org_ids
        )

    def visible_ids(self, user: User, resource_type: str) -> set[str]:
        """매칭 resource_id 집합(전체접근이면 호출부가 access_scope로 처리) — 하위호환 헬퍼."""
        scope = self.access_scope(user, resource_type)
        return set() if scope == ACCESS_ALL else scope

    def can_access(
        self,
        user: User,
        resource_type: str,
        resource_id: str,
        require: str = AccessLevel.VIEW,
    ) -> bool:
        """단건 가드 — 상세·세션생성·stream 모든 진입점에서 호출(IDOR 방지).

        전체접근(SYSADMIN·wildcard) 우선, 아니면 개별 grant 매칭. `require=EDIT`면 edit grant만 통과(§C2).
        """
        if user.role.is_admin:
            return True  # SYSADMIN 암묵 전체권 — 레벨 무관 full
        level = self.repo.best_level_for(
            resource_type,
            resource_id,
            user_role=str(user.role),
            user_id=user.id,
            org_ids=self.orgs.org_ids_for_user(user.id),
        )
        if level is None:
            return False
        return level == AccessLevel.EDIT if require == AccessLevel.EDIT else True

    def set_grants(
        self, resource_type: str, resource_id: str, grants: list[GrantInput]
    ) -> list[ResourceGrant]:
        """리소스의 grant 목록을 통째로 교체(저작)."""
        rows: list[ResourceGrant] = []
        seen: set[tuple[str, str | None]] = set()
        for g in grants:
            subject_id = None if g.subject_type == "all" else g.subject_id
            if g.subject_type != "all" and not subject_id:
                raise HTTPException(
                    status_code=400, detail=f"{g.subject_type} grant는 subject_id가 필요합니다."
                )
            key = (g.subject_type, subject_id)
            if key in seen:
                continue
            seen.add(key)
            rows.append(
                ResourceGrant(
                    resource_type=resource_type,
                    resource_id=resource_id,
                    subject_type=g.subject_type,
                    subject_id=subject_id,
                    access_level=g.access_level or "view",  # §C2 개인 공유 레벨
                )
            )
        self.repo.replace_for_resource(resource_type, resource_id, rows)
        return rows

    def list_grants(self, resource_type: str, resource_id: str) -> list[ResourceGrant]:
        return self.repo.for_resource(resource_type, resource_id)

    def purge(self, resource_type: str, resource_id: str) -> None:
        """리소스 삭제 시 grant 정리 — 소비 도메인이 삭제 트랜잭션에서 호출."""
        self.repo.purge(resource_type, resource_id)

    def purge_subject(self, subject_type: str, subject_id: str) -> None:
        """주체(그룹 등) 삭제 시 그 주체를 가리키는 grant 정리(테넌트 스코프)."""
        self.repo.purge_subject(subject_type, subject_id)


class RoleService:
    """테넌트 커스텀 역할·권한 (ADR-0037 §B·§I1). require_permission('role:manage')."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = RoleRepository(session)

    def list_roles(self) -> list[tuple[TenantRole, list[str], int]]:
        return [
            (r, self.repo.permissions(r.id), self.repo.count_users(r.id))
            for r in self.repo.list_roles()
        ]

    def get(self, role_id: str) -> TenantRole:
        r = self.repo.get(role_id)
        if r is None:
            raise HTTPException(status_code=404, detail="Role not found")
        return r

    def _validate_caps(self, capabilities: list[str]) -> list[str]:
        """테넌트 역할엔 테넌트 스코프 capability만 허용(플랫폼 capability 거부, §B1)."""
        valid = {c.value for c in Capability}
        out: list[str] = []
        for c in capabilities:
            if c not in valid:
                raise HTTPException(status_code=400, detail=f"알 수 없는 권한: {c}")
            if c in PLATFORM_CAPABILITIES:
                raise HTTPException(
                    status_code=400, detail=f"플랫폼 권한은 역할에 부여할 수 없습니다: {c}"
                )
            out.append(c)
        return out

    def create(self, req: RoleCreateRequest) -> TenantRole:
        slug = _slugify(req.name)
        if slug in _BUILTIN_SLUGS or self.repo.get_by_slug(slug) is not None:
            raise HTTPException(status_code=409, detail="이미 존재하는 역할입니다.")
        role = self.repo.save(TenantRole(slug=slug, name=req.name, is_builtin=False))
        self.repo.set_permissions(role.id, self._validate_caps(req.capabilities))
        return role

    def update(self, role_id: str, req: RoleUpdateRequest) -> TenantRole:
        role = self.get(role_id)
        if req.name is not None and not role.is_builtin:
            role.name = req.name
            self.repo.save(role)
        if req.capabilities is not None:
            if role.slug in _LOCKED_CAP_SLUGS:
                raise HTTPException(
                    status_code=400, detail="이 builtin 역할의 권한은 변경할 수 없습니다."
                )
            self.repo.set_permissions(role_id, self._validate_caps(req.capabilities))
        return role

    def delete(self, role_id: str) -> None:
        role = self.get(role_id)
        if role.is_builtin:
            raise HTTPException(status_code=400, detail="builtin 역할은 삭제할 수 없습니다.")
        # 배정 사용자는 기본 user 역할로 강등.
        user_role = self.repo.get_by_slug("user")
        for u in self.session.exec(select(User).where(User.role_id == role_id)).all():
            u.role = UserRole.USER
            u.role_id = user_role.id if user_role else None
            self.session.add(u)
        self.repo.set_permissions(role_id, [])
        self.repo.delete(role)

    def assign_user_role(self, user_id: int, role_id: str) -> User:
        from src.core.tenant import current_tenant_id

        role = self.get(role_id)
        user = self.session.get(User, user_id)
        if user is None or user.tenant_id != current_tenant_id():
            raise HTTPException(status_code=404, detail="User not found")
        # builtin이면 enum 캐시 동기화, 커스텀이면 baseline USER로 두고 권한은 role_id로.
        user.role = UserRole(role.slug.upper()) if role.slug in _BUILTIN_SLUGS else UserRole.USER
        user.role_id = role.id
        self.session.add(user)
        self.session.commit()
        self.session.refresh(user)
        return user


class PermissionCatalogService:
    """동적 권한 카탈로그 (§B1 개정) — 플랫폼 공용. 내장(is_system)은 보호, 커스텀은 CRUD.

    require 'permission:manage'(플랫폼). 테넌트 SYSADMIN은 이 권한을 자기 역할에 **부여**만 한다.
    """

    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = PermissionRepository(session)

    def list_all(self) -> list[Permission]:
        return self.repo.list_all()

    def create(self, req: PermissionCreateRequest) -> Permission:
        if self.repo.get(req.code) is not None:
            raise HTTPException(status_code=409, detail="이미 존재하는 권한 코드입니다.")
        return self.repo.save(
            Permission(
                code=req.code, label=req.label, description=req.description,
                domain_group=req.domain_group, scope=req.scope, is_system=False,
                sort_order=req.sort_order,
            )
        )

    def update(self, code: str, req: PermissionUpdateRequest) -> Permission:
        p = self.repo.get(code)
        if p is None:
            raise HTTPException(status_code=404, detail="Permission not found")
        for key, value in req.model_dump(exclude_unset=True).items():
            setattr(p, key, value)
        p.updated_at = datetime.utcnow()
        return self.repo.save(p)

    def delete(self, code: str) -> None:
        p = self.repo.get(code)
        if p is None:
            raise HTTPException(status_code=404, detail="Permission not found")
        if p.is_system:
            raise HTTPException(status_code=400, detail="내장 권한은 삭제할 수 없습니다.")
        # 역할에서 이 권한 참조 제거(고아 정리) — 전 테넌트.
        for rp in self.session.exec(
            select(TenantRolePermission).where(TenantRolePermission.capability == code)
        ).all():
            self.session.delete(rp)
        self.session.commit()
        self.repo.delete(p)

    def ensure_builtins(self) -> None:
        """기동 시 내장 권한을 DB에 보장(upsert, is_system=True). 코드가 진실원."""
        for i, row in enumerate(CAPABILITY_CATALOG):
            code = row["capability"]
            existing = self.repo.get(code)
            if existing is None:
                self.repo.save(
                    Permission(
                        code=code, label=row["label"], description=None,
                        domain_group=row["group"], scope=row["scope"], is_system=True,
                        sort_order=i,
                    )
                )
            elif not existing.is_system or existing.scope != row["scope"]:
                existing.is_system = True
                existing.scope = row["scope"]
                existing.domain_group = row["group"]
                self.repo.save(existing)
