"""tenant 도메인 모델 (ADR-0037 §A1·§F). schema: llmonl.

- `Tenant`: 회사(테넌트). slug로 로그인·서브도메인 식별. 소프트 삭제(`deleted_at`, §A6).
- `PlatformGrant`: 교차 테넌트 위임 (§F1) — (대상 테넌트 범위) × (capability).
  `tenant_scope='*'`=전 테넌트, `capability='*'`=전체. 플랫폼 전역(테넌트 스코프 아님).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from pydantic import NaiveDatetime
from sqlmodel import Field, SQLModel

# 교차 테넌트 와일드카드 센티넬.
ALL_TENANTS = "*"
ALL_CAPABILITIES = "*"


def _uuid() -> str:
    return str(uuid.uuid4())


class TenantStatus(StrEnum):
    ACTIVE = "active"
    SUSPENDED = "suspended"


class Tenant(SQLModel, table=True):
    __tablename__ = "tenant"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    slug: str = Field(unique=True, index=True)
    name: str
    status: str = Field(default=TenantStatus.ACTIVE)
    # NULL=live. 설정 시 삭제 예정(즉시 차단, 유예 후 purge 배치가 하드 삭제 — §A6).
    deleted_at: NaiveDatetime | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)

    @property
    def is_active(self) -> bool:
        return self.status == TenantStatus.ACTIVE and self.deleted_at is None


class PlatformGrant(SQLModel, table=True):
    __tablename__ = "platform_grant"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    user_id: int = Field(index=True)
    tenant_scope: str  # '*' | tenant_id
    capability: str  # '*' | capability
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
