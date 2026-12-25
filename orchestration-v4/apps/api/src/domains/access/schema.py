"""access 도메인 DTO (ADR-0034). 응답은 라우터에서 `ApiResponse[T]`로 감싼다."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from src.domains.access.model import ResourceGrant, UserGroup

# ── user group ──


class UserGroupCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)


class UserGroupUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)


class UserGroupResponse(BaseModel):
    id: str
    name: str
    description: str | None
    member_count: int = 0
    created_at: datetime
    updated_at: datetime | None

    @classmethod
    def from_model(cls, g: UserGroup, *, member_count: int = 0) -> "UserGroupResponse":
        return cls(
            id=g.id,
            name=g.name,
            description=g.description,
            member_count=member_count,
            created_at=g.created_at,
            updated_at=g.updated_at,
        )


class MemberSetRequest(BaseModel):
    """그룹 멤버 교체 — user_id 목록 전체를 덮어쓴다."""

    user_ids: list[int] = Field(default_factory=list)


# ── resource grant (소비 도메인이 재사용) ──


class GrantInput(BaseModel):
    subject_type: str = Field(pattern="^(all|role|user|group)$")
    subject_id: str | None = None  # all이면 null


class GrantsSetRequest(BaseModel):
    """리소스의 grant 목록을 통째로 교체."""

    grants: list[GrantInput] = Field(default_factory=list)


class GrantResponse(BaseModel):
    id: str
    resource_type: str
    resource_id: str
    subject_type: str
    subject_id: str | None

    @classmethod
    def from_model(cls, g: ResourceGrant) -> "GrantResponse":
        return cls(
            id=g.id,
            resource_type=g.resource_type,
            resource_id=g.resource_id,
            subject_type=g.subject_type,
            subject_id=g.subject_id,
        )
