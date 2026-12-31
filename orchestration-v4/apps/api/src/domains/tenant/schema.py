"""tenant 도메인 DTO (ADR-0037 §A6·§F3). 응답은 라우터에서 ApiResponse[T]."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from src.domains.tenant.model import PlatformGrant, Tenant


_PATH_PATTERN = "^[a-z0-9][a-z0-9-]*$"


class TenantCreateRequest(BaseModel):
    # slug는 불변 내부 식별자. 생략 시 서비스가 랜덤 토큰으로 자동 생성(사용자 비노출, ADR-0037 §A1).
    slug: str | None = Field(default=None, min_length=2, max_length=63, pattern="^[a-z0-9][a-z0-9-]*$")
    name: str = Field(min_length=1, max_length=200)
    # 주소 식별자(`/t/<path>`). 생략 시 null(=path 접근 불가). 예약어·중복은 서비스가 검증.
    path: str | None = Field(default=None, min_length=2, max_length=63, pattern=_PATH_PATTERN)


class TenantUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    status: str | None = Field(default=None, pattern="^(active|suspended)$")
    # path 설정/변경. "" (빈 문자열)로 명시 해제. 미전송(None)이면 변경 안 함.
    path: str | None = Field(default=None, max_length=63)


class TenantResponse(BaseModel):
    id: str
    slug: str | None
    path: str | None
    name: str
    status: str
    deleted_at: datetime | None
    created_at: datetime
    updated_at: datetime | None

    @classmethod
    def from_model(cls, t: Tenant) -> TenantResponse:
        return cls(
            id=t.id, slug=t.slug, path=t.path, name=t.name, status=t.status,
            deleted_at=t.deleted_at, created_at=t.created_at, updated_at=t.updated_at,
        )


class TenantListResponse(BaseModel):
    """테넌트 목록 페이지 (서버 페이지네이션). admin 관리 테이블용."""

    items: list[TenantResponse]
    total: int


class TenantBrandingResponse(BaseModel):
    """공개 브랜딩 (ADR-0037 §A3) — 로그인 페이지 회사명 표시. active 테넌트만, 최소 필드."""

    path: str
    name: str

    @classmethod
    def from_model(cls, t: Tenant) -> TenantBrandingResponse:
        return cls(path=t.path or "", name=t.name)


class ProvisionAdminRequest(BaseModel):
    """테넌트 초기 SYSADMIN 생성 (§A6)."""

    username: str = Field(min_length=2, max_length=50)
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=128)


# ── 교차 테넌트 위임 (§F) ──


class PlatformGrantInput(BaseModel):
    tenant_scope: str = Field(min_length=1)  # '*' | tenant_id
    capability: str = Field(min_length=1)  # '*' | Capability


class PlatformGrantsSetRequest(BaseModel):
    grants: list[PlatformGrantInput] = Field(default_factory=list)


class PlatformGrantResponse(BaseModel):
    id: str
    user_id: int
    tenant_scope: str
    capability: str

    @classmethod
    def from_model(cls, g: PlatformGrant) -> PlatformGrantResponse:
        return cls(id=g.id, user_id=g.user_id, tenant_scope=g.tenant_scope, capability=g.capability)
