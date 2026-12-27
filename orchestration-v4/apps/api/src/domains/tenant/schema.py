"""tenant 도메인 DTO (ADR-0037 §A6·§F3). 응답은 라우터에서 ApiResponse[T]."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from src.domains.tenant.model import PlatformGrant, Tenant


class TenantCreateRequest(BaseModel):
    slug: str = Field(min_length=2, max_length=63, pattern="^[a-z0-9][a-z0-9-]*$")
    name: str = Field(min_length=1, max_length=200)


class TenantUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    status: str | None = Field(default=None, pattern="^(active|suspended)$")


class TenantResponse(BaseModel):
    id: str
    slug: str
    name: str
    status: str
    deleted_at: datetime | None
    created_at: datetime
    updated_at: datetime | None

    @classmethod
    def from_model(cls, t: Tenant) -> TenantResponse:
        return cls(
            id=t.id, slug=t.slug, name=t.name, status=t.status,
            deleted_at=t.deleted_at, created_at=t.created_at, updated_at=t.updated_at,
        )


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
