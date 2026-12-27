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
from typing import Any

from pydantic import NaiveDatetime
from sqlalchemy import Column
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel


def _uuid() -> str:
    return str(uuid.uuid4())


# ── capability 카탈로그 (ADR-0037 §B1) — 액션/관리 권한 고정 어휘 ──────────────
# 권한의 단일 진실원. 메뉴(§H)·역할(§B)·교차위임(§F)이 이 문자열을 참조한다.


class Capability(StrEnum):
    # 테넌트 스코프 — tenant_role에 부여 가능
    USER_MANAGE = "user:manage"
    ROLE_MANAGE = "role:manage"
    GROUP_MANAGE = "group:manage"
    ASSISTANT_AUTHOR = "assistant:author"
    RAG_MANAGE = "rag:manage"
    CONNECTOR_MANAGE = "connector:manage"
    LLM_RESOURCE_MANAGE = "llm_resource:manage"
    SKILL_MANAGE = "skill:manage"
    PLUGIN_AUTHOR = "plugin:author"
    WORKFLOW_MANAGE = "workflow:manage"
    MEETING_MANAGE = "meeting:manage"
    # 플랫폼 스코프 — tenant_role 부여 불가. PLATFORM_ADMIN/platform_grant(§F)로만.
    TENANT_MANAGE = "tenant:manage"
    TENANT_PROVISION = "tenant:provision"
    TENANT_READ = "tenant:read"
    SUPPORT_READ = "support:read"
    MENU_MANAGE = "menu:manage"
    PERMISSION_MANAGE = "permission:manage"  # 권한 카탈로그 정의(동적 권한, §B1 개정)


# 플랫폼 스코프 capability — tenant_role 매트릭스에 노출하지 않는다(§B1·§I1).
PLATFORM_CAPABILITIES: frozenset[str] = frozenset(
    {
        Capability.TENANT_MANAGE,
        Capability.TENANT_PROVISION,
        Capability.TENANT_READ,
        Capability.SUPPORT_READ,
        Capability.MENU_MANAGE,
        Capability.PERMISSION_MANAGE,
    }
)
# 테넌트 스코프 capability — SYSADMIN 암묵 전체권(§B3)·역할 편집기 매트릭스 대상.
TENANT_CAPABILITIES: frozenset[str] = frozenset(c for c in Capability) - PLATFORM_CAPABILITIES

# GET /permissions 카탈로그 (§I5) — 라벨·도메인그룹·스코프. 프론트 하드코딩 금지, 백엔드 단일 소스.
# (capability, group, scope, label) 튜플에서 빌드 — 역할 편집기 매트릭스·교차위임 선택기가 사용.
_CATALOG_ROWS: list[tuple[str, str, str, str]] = [
    (Capability.USER_MANAGE, "user", "tenant", "사용자 관리"),
    (Capability.ROLE_MANAGE, "access", "tenant", "역할·권한 관리"),
    (Capability.GROUP_MANAGE, "access", "tenant", "그룹 관리"),
    (Capability.ASSISTANT_AUTHOR, "assistant", "tenant", "어시스턴트 저작"),
    (Capability.RAG_MANAGE, "rag", "tenant", "지식베이스 관리"),
    (Capability.CONNECTOR_MANAGE, "connector", "tenant", "커넥터 관리"),
    (Capability.LLM_RESOURCE_MANAGE, "llm", "tenant", "LLM 리소스 관리"),
    (Capability.SKILL_MANAGE, "skill", "tenant", "스킬 관리"),
    (Capability.PLUGIN_AUTHOR, "plugin", "tenant", "플러그인 저작"),
    (Capability.WORKFLOW_MANAGE, "workflow", "tenant", "워크플로우 관리"),
    (Capability.MEETING_MANAGE, "meeting", "tenant", "회의록 관리"),
    (Capability.TENANT_MANAGE, "platform", "platform", "테넌트 관리"),
    (Capability.TENANT_PROVISION, "platform", "platform", "테넌트 프로비저닝·교차위임"),
    (Capability.TENANT_READ, "platform", "platform", "테넌트 조회"),
    (Capability.SUPPORT_READ, "platform", "platform", "교차 테넌트 읽기"),
    (Capability.MENU_MANAGE, "platform", "platform", "메뉴 관리"),
    (Capability.PERMISSION_MANAGE, "platform", "platform", "권한 카탈로그 관리"),
]
# 내장 권한 시드 소스 (동적 권한 §B1 개정) — 기동 시 permission 테이블에 is_system=true로 upsert.
# 런타임 커스텀 권한은 이 목록 밖에서 DB에 추가된다. GET /permissions는 DB(내장+커스텀)를 반환.
CAPABILITY_CATALOG: list[dict[str, str]] = [
    {"capability": c, "group": g, "scope": s, "label": label}
    for c, g, s, label in _CATALOG_ROWS
]


# 동적 권한 카탈로그 (§B1 개정) — 플랫폼 공용(테넌트 스코프 아님), menu와 동형.
# 내장(is_system)은 코드 require_permission가 참조 → 삭제·code 변경 금지. 커스텀은 PLATFORM_ADMIN이 CRUD.
class Permission(SQLModel, table=True):
    __tablename__ = "permission"
    __table_args__ = {"schema": "llmonl"}

    code: str = Field(primary_key=True)  # 'assistant:author' | 'custom:report'
    label: str
    description: str | None = Field(default=None)
    domain_group: str = Field(default="custom")  # UI 그룹핑
    scope: str = Field(default="tenant")  # tenant | platform
    is_system: bool = Field(default=False)
    sort_order: int = Field(default=0)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


# resource_id 센티넬 — "해당 resource_type의 모든 리소스"(전체접근 wildcard grant).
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
    # 개인 리소스 공유 (ADR-0037 §C) — 소유자 자동 접근 + 동료 공유(access_level).
    PROJECT = "project"
    RAG_GROUP = "rag_group"  # 지식베이스(프로젝트/개인)
    MEETING = "meeting"
    CHAT = "chat"
    WORKFLOW = "workflow"
    SKILL = "skill"


class AccessLevel(StrEnum):
    """grant 접근 레벨 (§C2). 가시성 grant는 VIEW, 개인 공유는 VIEW|EDIT. 소유자는 항상 full."""

    VIEW = "view"
    EDIT = "edit"


# tenant_id는 ADR-0037 §A5로 전 테넌트 소유 테이블에 추가된다. Phase 1은 nullable(마이그레이션
# backfill 후 Phase 2에서 NOT NULL 승격). 신규 삽입은 core/db.py before_flush 이벤트가 스탬프한다.
class UserGroup(SQLModel, table=True):
    __tablename__ = "user_group"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)
    name: str
    description: str | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class UserGroupMember(SQLModel, table=True):
    __tablename__ = "user_group_member"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)
    group_id: str = Field(index=True)
    user_id: int = Field(index=True)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)


class ResourceGrant(SQLModel, table=True):
    __tablename__ = "resource_grant"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)
    resource_type: str = Field(index=True)  # ResourceType
    resource_id: str = Field(index=True)
    subject_type: str  # SubjectType
    subject_id: str | None = Field(default=None, index=True)  # all이면 None
    access_level: str = Field(default=AccessLevel.VIEW)  # view | edit (§C2)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)


# ── 테넌트 RBAC (ADR-0037 §B2) — 커스텀 역할 + capability 집합 ────────────────


class TenantRole(SQLModel, table=True):
    __tablename__ = "tenant_role"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str = Field(index=True)
    slug: str  # sysadmin|manager|user|platform_admin|<custom-kebab>
    name: str
    is_builtin: bool = Field(default=False)  # 삭제·slug 변경 금지
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class TenantRolePermission(SQLModel, table=True):
    __tablename__ = "tenant_role_permission"
    __table_args__ = {"schema": "llmonl"}

    role_id: str = Field(primary_key=True)
    capability: str = Field(primary_key=True)  # Capability
    tenant_id: str | None = Field(default=None, index=True)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)


# ── 감사 로그 (ADR-0037 §J) — append-only. 플랫폼 전역(tenant_id는 대상 표시용) ──


class AuditLog(SQLModel, table=True):
    __tablename__ = "audit_log"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # 대상 테넌트(플랫폼 이벤트는 NULL)
    actor_user_id: int = Field(index=True)
    acting_as_tenant: str | None = Field(default=None)  # act-as 대상(§F)
    action: str = Field(index=True)  # role.update | user.role_change | grant.set | …
    target_type: str | None = Field(default=None)
    target_id: str | None = Field(default=None)
    before: dict[str, Any] | None = Field(default=None, sa_column=Column(JSONB))
    after: dict[str, Any] | None = Field(default=None, sa_column=Column(JSONB))
    request_id: str | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
