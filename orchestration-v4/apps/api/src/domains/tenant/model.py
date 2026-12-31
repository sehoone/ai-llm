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

# 예약 path (ADR-0037 §A3 개정). portal 최상위 라우트·시스템 경로와 충돌 방지.
# (`/t/<path>` 네임스페이스라 실제 충돌은 적지만 혼동·오입력을 막는다.)
RESERVED_TENANT_PATHS = frozenset(
    {"platform", "default", "admin", "api", "t", "login", "register", "health", "public", "_next"}
)


def _uuid() -> str:
    return str(uuid.uuid4())


class TenantStatus(StrEnum):
    ACTIVE = "active"
    SUSPENDED = "suspended"


class Tenant(SQLModel, table=True):
    __tablename__ = "tenant"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    # 잘 알려진 이름(코드 상수로 지목). 시스템('platform')·기본('default') 테넌트만 보유.
    # 일반 테넌트는 NULL — 참조는 id(PK), 주소는 path가 담당하므로 slug 불필요(ADR-0037 §A1).
    slug: str | None = Field(default=None, unique=True, index=True)
    # 주소 식별자 (ADR-0037 §A3 개정). `/t/<path>` 진입에 쓰는 편집가능 주소. slug(내부 불변)와 분리.
    # NULL=path로 접근 불가(기본·시스템 테넌트). Postgres는 UNIQUE에 다중 NULL 허용.
    path: str | None = Field(default=None, unique=True, index=True)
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
