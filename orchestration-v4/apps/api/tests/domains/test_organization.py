"""조직(계층형) 통합 테스트 (ADR-0040).

조상 확장 grant·cascade 삭제·사이클 방지·테넌트 격리를 실 Postgres로 검증한다.
DB 미도달이면 skip(레포 관례 — DB 흐름은 라이브 검증).

실행(로컬 스택 기동 상태):
  ENV_FILE=../../deploy/environments/local/api.env uv run pytest tests/domains/test_organization.py
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlmodel import Session

from src.core.db import engine, ping
from src.core.tenant import reset_request_context, set_request_context
from src.domains.access.repository import OrganizationRepository
from src.domains.access.schema import (
    GrantInput,
    OrganizationCreateRequest,
    OrganizationUpdateRequest,
)
from src.domains.access.service import GrantService, OrganizationService
from src.domains.user.model import User, UserRole

pytestmark = pytest.mark.skipif(not ping(), reason="DB 미도달 — 조직 통합 테스트 skip (라이브 검증)")

_CLEAN_TABLES = ("organization_member", "organization", "resource_grant")
_ASSISTANT = "assistant"


def _user(uid: int, tenant: str, role: UserRole = UserRole.USER) -> User:
    return User(id=uid, tenant_id=tenant, username=f"u{uid}", email=f"u{uid}@test", role=role)


def _ctx(tenant: str) -> None:
    set_request_context(tenant_id=tenant, home_tenant_id=tenant, capabilities=frozenset())


@pytest.fixture
def tenants() -> Iterator[tuple[str, str]]:
    """격리된 테스트 테넌트 2개 — 종료 시 해당 tenant_id 행을 모두 삭제."""
    ta, tb = f"t-{uuid.uuid4()}", f"t-{uuid.uuid4()}"
    yield ta, tb
    reset_request_context()
    with Session(engine) as s:
        for t in (ta, tb):
            for tbl in _CLEAN_TABLES:
                s.execute(text(f"DELETE FROM llmonl.{tbl} WHERE tenant_id = :t"), {"t": t})
        s.commit()


@pytest.fixture
def db() -> Iterator[Session]:
    with Session(engine) as s:
        yield s
    reset_request_context()


def _make_tree(svc: OrganizationService) -> tuple[str, str, str]:
    """본부 > 개발부 > 팀A 생성 후 (본부, 개발부, 팀A) id 반환."""
    hq = svc.create(OrganizationCreateRequest(name="본부"))
    dev = svc.create(OrganizationCreateRequest(name="개발부", parent_id=hq.id))
    team = svc.create(OrganizationCreateRequest(name="팀A", parent_id=dev.id))
    return hq.id, dev.id, team.id


# ── §3 조상 확장: 사용자 소속 = 직속 + 모든 조상 ──────────────────────────────
def test_org_ids_for_user_expands_ancestors(db: Session, tenants: tuple[str, str]) -> None:
    ta, _tb = tenants
    _ctx(ta)
    svc = OrganizationService(db)
    hq, dev, team = _make_tree(svc)
    svc.set_members(team, [50001])  # 팀A에만 직속 배정

    repo = OrganizationRepository(db)
    org_ids = set(repo.org_ids_for_user(50001))
    assert org_ids == {team, dev, hq}  # 직속 팀A + 조상(개발부·본부)


# ── §3 상위 조직 grant가 하위 전원에 상속 ────────────────────────────────────
def test_ancestor_grant_inherited_by_descendant_member(
    db: Session, tenants: tuple[str, str]
) -> None:
    ta, _tb = tenants
    _ctx(ta)
    svc = OrganizationService(db)
    hq, _dev, team = _make_tree(svc)
    svc.set_members(team, [50002])

    member = _user(50002, ta)
    outsider = _user(50003, ta)

    grants = GrantService(db)
    grants.set_grants(
        _ASSISTANT, "asst-1", [GrantInput(subject_type="organization", subject_id=hq)]
    )

    # 본부 grant → 팀A 멤버 접근 가능(조상 확장).
    assert grants.can_access(member, _ASSISTANT, "asst-1") is True
    # 어느 조직에도 없는 사용자 → 비노출.
    assert grants.can_access(outsider, _ASSISTANT, "asst-1") is False
    # 목록 필터도 동일.
    assert "asst-1" in grants.visible_ids(member, _ASSISTANT)
    assert "asst-1" not in grants.visible_ids(outsider, _ASSISTANT)


# ── §4 cascade: 상위 삭제 시 후손·멤버십·grant 정리 ──────────────────────────
def test_cascade_delete_removes_descendants_members_grants(
    db: Session, tenants: tuple[str, str]
) -> None:
    ta, _tb = tenants
    _ctx(ta)
    svc = OrganizationService(db)
    hq, dev, team = _make_tree(svc)
    svc.set_members(team, [50004])
    grants = GrantService(db)
    grants.set_grants(
        _ASSISTANT, "asst-2", [GrantInput(subject_type="organization", subject_id=dev)]
    )

    svc.delete(hq)  # 본부 삭제 → 개발부·팀A·멤버십·dev grant 전부 정리

    repo = OrganizationRepository(db)
    assert repo.get(hq) is None
    assert repo.get(dev) is None
    assert repo.get(team) is None
    assert repo.org_ids_for_user(50004) == []
    # dev를 가리키던 organization grant도 사라짐.
    assert all(g.subject_id != dev for g in grants.list_grants(_ASSISTANT, "asst-2"))


# ── §4 사이클 방지: 후손을 상위로 지정 거부 ──────────────────────────────────
def test_cycle_prevention(db: Session, tenants: tuple[str, str]) -> None:
    ta, _tb = tenants
    _ctx(ta)
    svc = OrganizationService(db)
    hq, _dev, team = _make_tree(svc)

    # 본부의 상위를 자기 후손(팀A)으로 → 400.
    with pytest.raises(HTTPException) as ei:
        svc.update(hq, OrganizationUpdateRequest(parent_id=team))
    assert ei.value.status_code == 400

    # 자기 자신을 상위로 → 400.
    with pytest.raises(HTTPException) as ej:
        svc.update(hq, OrganizationUpdateRequest(parent_id=hq))
    assert ej.value.status_code == 400


# ── 테넌트 격리 ──────────────────────────────────────────────────────────────
def test_tenant_isolation(db: Session, tenants: tuple[str, str]) -> None:
    ta, tb = tenants
    _ctx(ta)
    svc_a = OrganizationService(db)
    hq, _dev, _team = _make_tree(svc_a)

    # 다른 테넌트에서는 보이지 않고 단건 조회도 404(IDOR).
    _ctx(tb)
    svc_b = OrganizationService(db)
    assert all(o.id != hq for o, _c in svc_b.list_orgs())
    with pytest.raises(HTTPException) as ei:
        svc_b.get(hq)
    assert ei.value.status_code == 404
