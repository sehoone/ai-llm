"""access 도메인 DTO (ADR-0034·0040). 응답은 라우터에서 `ApiResponse[T]`로 감싼다."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from src.domains.access.model import Organization, Permission, ResourceGrant, TenantRole

# ── organization (계층형 조직, ADR-0040) ──


class OrganizationCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    parent_id: str | None = Field(default=None)  # NULL=테넌트 직속 루트


class OrganizationUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    parent_id: str | None = Field(default=None)  # 상위 조직 변경(사이클은 서비스가 검증)


class OrganizationResponse(BaseModel):
    id: str
    parent_id: str | None
    name: str
    description: str | None
    member_count: int = 0
    created_at: datetime
    updated_at: datetime | None

    @classmethod
    def from_model(cls, g: Organization, *, member_count: int = 0) -> OrganizationResponse:
        return cls(
            id=g.id,
            parent_id=g.parent_id,
            name=g.name,
            description=g.description,
            member_count=member_count,
            created_at=g.created_at,
            updated_at=g.updated_at,
        )


class MemberSetRequest(BaseModel):
    """그룹 멤버 교체 — user_id 목록 전체를 덮어쓴다."""

    user_ids: list[int] = Field(default_factory=list)


# ── 테넌트 디렉터리 (개인 공유 picker용 — ADR-0037 §C3) ──
# 관리 목록(user:manage)과 달리 **모든 인증 사용자**가 자기 테넌트의 공유 대상을 고를 수 있게
# 최소 필드만 노출. 민감정보(역할·상태 등) 제외.


class DirectoryUser(BaseModel):
    id: int
    username: str
    email: str


class DirectoryOrganization(BaseModel):
    id: str
    name: str
    member_count: int = 0


# ── resource grant (소비 도메인이 재사용) ──


class GrantInput(BaseModel):
    subject_type: str = Field(pattern="^(all|role|user|organization)$")
    subject_id: str | None = None  # all이면 null
    # 개인 공유용(§C2). 미지정(None)=view. optional로 둬 가시성 grant 호출부는 생략 가능.
    access_level: str | None = Field(default=None, pattern="^(view|edit)$")


class GrantsSetRequest(BaseModel):
    """리소스의 grant 목록을 통째로 교체."""

    grants: list[GrantInput] = Field(default_factory=list)


class GrantResponse(BaseModel):
    id: str
    resource_type: str
    resource_id: str
    subject_type: str
    subject_id: str | None
    access_level: str = "view"

    @classmethod
    def from_model(cls, g: ResourceGrant) -> GrantResponse:
        return cls(
            id=g.id,
            resource_type=g.resource_type,
            resource_id=g.resource_id,
            subject_type=g.subject_type,
            subject_id=g.subject_id,
            access_level=getattr(g, "access_level", "view"),
        )


# ── 역할·권한 (ADR-0037 §B·§I1) ──


class RoleCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    capabilities: list[str] = Field(default_factory=list)


class RoleUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    capabilities: list[str] | None = None  # None=미변경, []=전부 해제


class RoleAssignRequest(BaseModel):
    user_id: int
    role_id: str


class RoleResponse(BaseModel):
    id: str
    slug: str
    name: str
    is_builtin: bool
    capabilities: list[str] = Field(default_factory=list)
    user_count: int = 0

    @classmethod
    def from_model(
        cls, r: TenantRole, *, capabilities: list[str] | None = None, user_count: int = 0
    ) -> RoleResponse:
        return cls(
            id=r.id,
            slug=r.slug,
            name=r.name,
            is_builtin=r.is_builtin,
            capabilities=capabilities or [],
            user_count=user_count,
        )


class CapabilityResponse(BaseModel):
    capability: str
    group: str
    scope: str
    label: str


# ── 동적 권한 카탈로그 (§B1 개정) — 관리 화면용 ──


class PermissionResponse(BaseModel):
    code: str
    label: str
    description: str | None
    domain_group: str
    scope: str
    is_system: bool
    sort_order: int

    @classmethod
    def from_model(cls, p: "Permission") -> "PermissionResponse":
        return cls(
            code=p.code, label=p.label, description=p.description,
            domain_group=p.domain_group, scope=p.scope, is_system=p.is_system,
            sort_order=p.sort_order,
        )


class PermissionCreateRequest(BaseModel):
    code: str = Field(min_length=3, max_length=64, pattern=r"^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$")
    label: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    domain_group: str = Field(default="custom", max_length=50)
    scope: str = Field(default="tenant", pattern="^(tenant|platform)$")
    sort_order: int = 0


class PermissionUpdateRequest(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    domain_group: str | None = Field(default=None, max_length=50)
    sort_order: int | None = None
