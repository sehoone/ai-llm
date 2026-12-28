"""RAG 테넌시·권한·공유 스코핑 통합 테스트 (ADR-0038 §A·§B·§C·§D·§F·§G).

실 Postgres(pgvector)가 필요하다 — 로컬 스택이 떠 있고 settings가 그 DB를 가리킬 때만 실행된다.
DB 미도달이면 **skip**(레포 관례: DB 흐름은 라이브 검증). 기본 `poe test`는 env를 안 읽어 skip된다.

실행(로컬 스택 기동 상태):
  ENV_FILE=../../deploy/environments/local/api.env uv run pytest tests/domains/test_rag_scoping.py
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
from src.domains.access.model import Capability
from src.domains.access.schema import GrantInput
from src.domains.rag.model import Document, RagType
from src.domains.rag.schema import DocumentUploadRequest, GroupCreateRequest
from src.domains.rag.service import RagService
from src.domains.user.model import User, UserRole

pytestmark = pytest.mark.skipif(not ping(), reason="DB 미도달 — RAG 통합 테스트 skip (라이브 검증)")

_DIM = 1536
_RAG_MANAGE = frozenset({Capability.RAG_MANAGE})
_UISO = RagType.USER_ISOLATED
_CSHARE = RagType.CHATBOT_SHARED
_CLEAN_TABLES = (
    "rag_embedding",
    "document",
    "rag_key_config",
    "rag_group_config",
    "resource_grant",
)


def _user(uid: int, tenant: str, role: UserRole = UserRole.USER) -> User:
    return User(id=uid, tenant_id=tenant, username=f"u{uid}", email=f"u{uid}@test", role=role)


def _ctx(tenant: str, caps: frozenset[str] = frozenset()) -> None:
    set_request_context(tenant_id=tenant, home_tenant_id=tenant, capabilities=caps)


def _doc(
    svc: RagService,
    *,
    key: str,
    rag_type: RagType,
    owner: int | None,
    group_id: str,
) -> Document:
    return svc.repo.create_document(
        Document(
            user_id=owner,
            rag_key=key,
            rag_group_id=group_id,
            rag_type=rag_type,
            filename=f"{key}.txt",
            content="hello",
        )
    )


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


# ── §A 테넌트 격리 + §C IDOR ────────────────────────────────────────────────
def test_tenant_isolation_and_idor(db: Session, tenants: tuple[str, str]) -> None:
    ta, tb = tenants
    ua, ub = _user(90001, ta), _user(90002, tb)

    _ctx(ta, _RAG_MANAGE)
    ga = RagService(db).create_group(ua, GroupCreateRequest(name="alpha"))

    # 다른 테넌트에서는 보이지 않는다(§A).
    _ctx(tb, _RAG_MANAGE)
    svc_b = RagService(db)
    assert all(g.id != ga.id for (g, _k, _d) in svc_b.list_groups(ub))
    # 교차 테넌트 단건 조회는 404(§C IDOR).
    with pytest.raises(HTTPException) as ei:
        svc_b.get_accessible_group(ga.id, ub)
    assert ei.value.status_code == 404


# ── ADR-0039 A1: managed 필터 (프로비저닝 그룹은 admin 카탈로그 제외) ──────────
def test_managed_filter_excludes_provisioned_groups(db: Session, tenants: tuple[str, str]) -> None:
    ta, _tb = tenants
    u = _user(90011, ta)
    _ctx(ta, _RAG_MANAGE)
    svc = RagService(db)
    svc.create_group(u, GroupCreateRequest(name="kb-managed"))  # managed=True
    provisioned = svc.provision_group(u, name="kb-internal", managed=False)
    names = {g.name for (g, _k, _d) in svc.list_groups(u)}
    assert "kb-managed" in names
    assert "kb-internal" not in names  # 프로비저닝(managed=false)은 목록 제외
    assert svc.repo.get_group(provisioned.id) is not None  # 단건 조회는 내부용으로 가능


# ── §G/ADR-0039 §D: group_id로 동명 그룹 완전 분리 (owner-scope 대체) ──────────
def test_group_id_isolates_same_named_groups(db: Session, tenants: tuple[str, str]) -> None:
    ta, _tb = tenants
    ua, ub = _user(90003, ta), _user(90004, ta)  # 같은 테넌트, 동명 그룹(다른 group_id)

    _ctx(ta, _RAG_MANAGE)
    svc = RagService(db)
    ga = svc.create_group(ua, GroupCreateRequest(name="dup"))
    gb = svc.create_group(ub, GroupCreateRequest(name="dup"))
    _doc(svc, key="a", rag_type=_UISO, owner=ua.id, group_id=ga.id)
    _doc(svc, key="shared", rag_type=_CSHARE, owner=None, group_id=ga.id)
    _doc(svc, key="b", rag_type=_UISO, owner=ub.id, group_id=gb.id)

    # group_id 정밀 분리: ga는 a·shared, gb는 b. 이름이 같아도 안 섞인다.
    assert {d.rag_key for d in svc.repo.list_documents_in_group(ga.id)} == {"a", "shared"}
    assert {d.rag_key for d in svc.repo.list_documents_in_group(gb.id)} == {"b"}
    assert svc.group_counts_for(ga)[1] == 2
    assert svc.group_counts_for(gb)[1] == 1


# ── §D capability 게이트 ────────────────────────────────────────────────────
def test_shared_upload_requires_rag_manage(db: Session, tenants: tuple[str, str]) -> None:
    ta, _tb = tenants
    ua = _user(90005, ta)
    _ctx(ta, frozenset())  # rag:manage 없음
    req = DocumentUploadRequest(
        rag_key="k", group_id="g", rag_type=_CSHARE, filename="f", content="c"
    )
    with pytest.raises(HTTPException) as ei:
        RagService(db).ingest_document(ua, req)
    assert ei.value.status_code == 403


# ── §F grant 공유 ───────────────────────────────────────────────────────────
def test_group_sharing_grants_access(db: Session, tenants: tuple[str, str]) -> None:
    ta, _tb = tenants
    owner, grantee, outsider = _user(90006, ta), _user(90007, ta), _user(90008, ta)

    _ctx(ta, _RAG_MANAGE)
    svc = RagService(db)
    g = svc.create_group(owner, GroupCreateRequest(name="team-kb"))
    _doc(svc, key="doc1", rag_type=_UISO, owner=owner.id, group_id=g.id)
    svc.set_group_shares(
        g.id,
        owner,
        [GrantInput(subject_type="user", subject_id=str(grantee.id), access_level="view")],
    )

    # 피공유자: 'shared with me' 노출 + owner-pinned 문서 열람.
    _ctx(ta, frozenset())
    svc_g = RagService(db)
    assert any(sg.id == g.id for sg in svc_g.list_shared_groups(grantee))
    assert {d.rag_key for d in svc_g.list_accessible_group_documents(g.id, grantee)} == {"doc1"}

    # 비공유자: 403.
    with pytest.raises(HTTPException) as ei:
        svc_g.list_accessible_group_documents(g.id, outsider)
    assert ei.value.status_code == 403


# ── §B 검색 가시성 (tenant + rag_type) ──────────────────────────────────────
def test_search_visibility_branch(db: Session, tenants: tuple[str, str]) -> None:
    ta, tb = tenants
    ua, ub = _user(90009, ta), _user(90010, ta)
    vec = [0.1] * _DIM

    _ctx(ta, _RAG_MANAGE)
    svc = RagService(db)
    g = svc.create_group(ua, GroupCreateRequest(name="kb"))
    d_shared = _doc(svc, key="s", rag_type=_CSHARE, owner=None, group_id=g.id)
    d_mine = _doc(svc, key="m", rag_type=_UISO, owner=ua.id, group_id=g.id)
    d_other = _doc(svc, key="o", rag_type=_UISO, owner=ub.id, group_id=g.id)
    pairs = (
        (d_shared, "chatbot_shared"),
        (d_mine, "user_isolated"),
        (d_other, "user_isolated"),
    )
    for d, rt in pairs:
        svc.repo.insert_embeddings(
            doc_id=d.id,
            rag_key=d.rag_key,
            rag_group_id=g.id,
            rag_type=rt,
            chunks=["hello"],
            vectors=[vec],
        )

    # group_id 검색 + visible_to=ua: 공유 + 본인 사유, 타인 사유 제외(§B·ADR-0039 §E).
    hits = svc.repo.vector_search_group(group_id=g.id, query_vector=vec, visible_to=ua.id)
    assert {h["doc_id"] for h in hits} == {d_shared.id, d_mine.id}

    # 다른 테넌트 컨텍스트에서는 아무것도 안 보인다(§A·§B tenant 필터).
    _ctx(tb, _RAG_MANAGE)
    assert RagService(db).repo.vector_search_group(group_id=g.id, query_vector=vec) == []


# ── ADR-0039 A4b: 교차-그룹 검색 (접근 가능 그룹 가로지름) ──────────────────────
def test_cross_group_search_spans_accessible(db: Session, tenants: tuple[str, str]) -> None:
    ta, _tb = tenants
    owner, me = _user(90012, ta), _user(90013, ta)
    vec = [0.1] * _DIM

    _ctx(ta, _RAG_MANAGE)
    svc = RagService(db)
    g_mine = svc.create_group(me, GroupCreateRequest(name="mine"))
    g_shared = svc.create_group(owner, GroupCreateRequest(name="shared"))
    g_secret = svc.create_group(owner, GroupCreateRequest(name="secret"))
    docs = {
        g_mine.id: _doc(svc, key="k1", rag_type=_CSHARE, owner=None, group_id=g_mine.id),
        g_shared.id: _doc(svc, key="k2", rag_type=_CSHARE, owner=None, group_id=g_shared.id),
        g_secret.id: _doc(svc, key="k3", rag_type=_CSHARE, owner=None, group_id=g_secret.id),
    }
    for gid, d in docs.items():
        svc.repo.insert_embeddings(
            doc_id=d.id, rag_key=d.rag_key, rag_group_id=gid,
            rag_type="chatbot_shared", chunks=["hello"], vectors=[vec],
        )
    svc.set_group_shares(
        g_shared.id, owner,
        [GrantInput(subject_type="user", subject_id=str(me.id), access_level="view")],
    )

    # me의 접근 가능 그룹 = 소유(mine) ∪ 공유(shared), secret 제외.
    _ctx(ta, frozenset())
    svc_me = RagService(db)
    assert set(svc_me.accessible_group_ids(me)) == {g_mine.id, g_shared.id}
    # 교차-그룹 검색이 두 그룹만 가로지른다(secret 비노출).
    hits = svc_me.repo.vector_search_group(
        group_ids=svc_me.accessible_group_ids(me), query_vector=vec, visible_to=me.id
    )
    assert {h["doc_id"] for h in hits} == {docs[g_mine.id].id, docs[g_shared.id].id}
