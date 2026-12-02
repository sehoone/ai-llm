"""access 도메인 테이블 (ADR-0034). schema: llmonl.

접근 제어 primitive를 한 곳에 집약한다 — 특정 리소스 도메인에 묶이지 않는다.

- `user_group` / `user_group_member`: 공용 그룹·멤버십(부서·팀). `users.role`(단일값)과 직교하는 다대다.
- `resource_grant`: (resource_type, resource_id) × (subject_type, subject_id) 범용 접근 부여.
  리소스를 문자열 쌍으로만 식별 → 어떤 도메인과도 FK·import 없이 느슨 결합.
  allow-only — grant가 하나도 없으면 비노출(안전 기본값).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from pydantic import NaiveDatetime
from sqlmodel import Field, SQLModel


def _uuid() -> str:
    return str(uuid.uuid4())


# resource_id 센티넬 — "해당 resource_type의 모든 리소스"(전체접근 wildcard grant, ADR-0035 §2).
# uuid와 충돌하지 않는 값. 전체접근 범위를 나타내는 access_scope 반환 상수도 함께 둔다.
ALL_RESOURCES = "*"
ACCESS_ALL = "ALL"


class SubjectType(StrEnum):
    ALL = "all"
    ROLE = "role"
    USER = "user"
    GROUP = "group"


class ResourceType(StrEnum):
    """grant가 식별하는 리소스 종류 — 오타 방지용 상수. 새 소비 도메인 추가 시 여기에 더한다."""

    ASSISTANT = "assistant"


class UserGroup(SQLModel, table=True):
    __tablename__ = "user_group"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    name: str
    description: str | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class UserGroupMember(SQLModel, table=True):
    __tablename__ = "user_group_member"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    group_id: str = Field(index=True)
    user_id: int = Field(index=True)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)


class ResourceGrant(SQLModel, table=True):
    __tablename__ = "resource_grant"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    resource_type: str = Field(index=True)  # ResourceType
    resource_id: str = Field(index=True)
    subject_type: str  # SubjectType
    subject_id: str | None = Field(default=None, index=True)  # all이면 None
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
