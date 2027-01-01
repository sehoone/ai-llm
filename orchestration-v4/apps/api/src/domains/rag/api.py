"""rag 도메인 라우터 (ADR-0012). 그룹·키 CRUD + 문서 수집·검색.

web `src/api/rag.ts` 계약과 경로·필드 정렬(그룹/키 update는 PUT).
chat 사전 주입은 `domains/chat.ChatService._augment_with_rag`로 연결됨(group_id 기준 — ADR-0039).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.model import Capability
from src.domains.access.schema import GrantResponse, GrantsSetRequest
from src.domains.auth.dependencies import get_current_user, require_permission
from src.domains.rag.schema import (
    AccessibleSearchRequest,
    DocumentResponse,
    DocumentUploadRequest,
    DocumentUploadResponse,
    GroupCreateRequest,
    GroupResponse,
    GroupUpdateRequest,
    KeyCreateRequest,
    KeyResponse,
    KeyUpdateRequest,
    SearchRequest,
    SearchResultItem,
)
from src.domains.rag.service import RagService
from src.domains.user.model import User

router = APIRouter()

# 그룹·키 관리(지식베이스 운영)는 rag:manage 게이트 (ADR-0038 §D). 문서 업로드/삭제는
# 개인(user_isolated)·공유(chatbot_shared)가 공존하므로 서비스에서 rag_type 기준 분기한다.
_require_rag_manage = Depends(require_permission(Capability.RAG_MANAGE))


# ── 그룹 ──
@router.get("/groups", response_model=ApiResponse[list[GroupResponse]])
def list_groups(
    user: User = _require_rag_manage, session: Session = Depends(get_session)
) -> ApiResponse[list[GroupResponse]]:
    rows = RagService(session).list_groups(user)
    return ApiResponse.ok(
        [GroupResponse.from_model(g, key_count=kc, doc_count=dc) for (g, kc, dc) in rows]
    )


@router.post(
    "/groups", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[GroupResponse]
)
def create_group(
    req: GroupCreateRequest,
    user: User = _require_rag_manage,
    session: Session = Depends(get_session),
) -> ApiResponse[GroupResponse]:
    svc = RagService(session)
    g = svc.create_group(user, req)
    kc, dc = svc.group_counts(user, g)
    return ApiResponse.ok(GroupResponse.from_model(g, key_count=kc, doc_count=dc))


@router.put("/groups/{group_id}", response_model=ApiResponse[GroupResponse])
def update_group(
    group_id: str,
    req: GroupUpdateRequest,
    user: User = _require_rag_manage,
    session: Session = Depends(get_session),
) -> ApiResponse[GroupResponse]:
    svc = RagService(session)
    g = svc.update_group(user, group_id, req)
    kc, dc = svc.group_counts(user, g)
    return ApiResponse.ok(GroupResponse.from_model(g, key_count=kc, doc_count=dc))


@router.delete("/groups/{group_id}", response_model=ApiResponse[None])
def delete_group(
    group_id: str, user: User = _require_rag_manage, session: Session = Depends(get_session)
) -> ApiResponse[None]:
    RagService(session).delete_group(user, group_id)
    return ApiResponse.ok(None)


@router.get("/groups/{group_id}/keys", response_model=ApiResponse[list[KeyResponse]])
def list_group_keys(
    group_id: str, user: User = _require_rag_manage, session: Session = Depends(get_session)
) -> ApiResponse[list[KeyResponse]]:
    rows = RagService(session).list_group_keys(user, group_id)
    return ApiResponse.ok([KeyResponse.from_model(k, doc_count=dc) for (k, dc) in rows])


# ── 그룹 개인 공유 (ADR-0038 §F) — 소유자가 그룹을 동료에게 공유. 수신자는 rag:manage 불요.
# 정적 /groups/shared는 파라미터 경로보다 먼저 선언(죽은 매칭 방지).
@router.get("/groups/shared", response_model=ApiResponse[list[GroupResponse]])
def list_shared_groups(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[GroupResponse]]:
    svc = RagService(session)
    out: list[GroupResponse] = []
    for g in svc.list_shared_groups(user):
        kc, dc = svc.group_counts_for(g)
        out.append(GroupResponse.from_model(g, key_count=kc, doc_count=dc))
    return ApiResponse.ok(out)


@router.get("/groups/{group_id}/shares", response_model=ApiResponse[list[GrantResponse]])
def list_group_shares(
    group_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[GrantResponse]]:
    rows = RagService(session).list_group_shares(group_id, user)
    return ApiResponse.ok([GrantResponse.from_model(g) for g in rows])


@router.put("/groups/{group_id}/shares", response_model=ApiResponse[list[GrantResponse]])
def set_group_shares(
    group_id: str,
    req: GrantsSetRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[GrantResponse]]:
    rows = RagService(session).set_group_shares(group_id, user, req.grants)
    return ApiResponse.ok([GrantResponse.from_model(g) for g in rows])


# 공유 수신자가 그룹 문서 열람 — owner-pinned (ADR-0038 §G). rag:manage 불요(소유자 ∪ 공유).
@router.get("/groups/{group_id}/documents", response_model=ApiResponse[list[DocumentResponse]])
def list_group_documents(
    group_id: str,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[DocumentResponse]]:
    docs = RagService(session).list_accessible_group_documents(group_id, user)
    return ApiResponse.ok([DocumentResponse.from_model(d) for d in docs])


# ── 키 ──
@router.get("/keys", response_model=ApiResponse[list[KeyResponse]])
def list_keys(
    group_id: str | None = Query(default=None),
    user: User = _require_rag_manage,
    session: Session = Depends(get_session),
) -> ApiResponse[list[KeyResponse]]:
    rows = RagService(session).list_keys(user, group_id)
    return ApiResponse.ok([KeyResponse.from_model(k, doc_count=dc) for (k, dc) in rows])


@router.post("/keys", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[KeyResponse])
def create_key(
    req: KeyCreateRequest,
    user: User = _require_rag_manage,
    session: Session = Depends(get_session),
) -> ApiResponse[KeyResponse]:
    svc = RagService(session)
    k = svc.create_key(user, req)
    return ApiResponse.ok(KeyResponse.from_model(k, doc_count=svc.key_doc_count(k)))


@router.put("/keys/{key_id}", response_model=ApiResponse[KeyResponse])
def update_key(
    key_id: str,
    req: KeyUpdateRequest,
    user: User = _require_rag_manage,
    session: Session = Depends(get_session),
) -> ApiResponse[KeyResponse]:
    svc = RagService(session)
    k = svc.update_key(user, key_id, req)
    return ApiResponse.ok(KeyResponse.from_model(k, doc_count=svc.key_doc_count(k)))


@router.delete("/keys/{key_id}", response_model=ApiResponse[None])
def delete_key(
    key_id: str,
    delete_docs: bool = Query(default=False),
    user: User = _require_rag_manage,
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    RagService(session).delete_key(user, key_id, delete_docs)
    return ApiResponse.ok(None)


# ── 문서 ──
@router.post(
    "/documents",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiResponse[DocumentUploadResponse],
)
def upload_document(
    req: DocumentUploadRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[DocumentUploadResponse]:
    doc, indexed = RagService(session).ingest_document(user, req)
    return ApiResponse.ok(
        DocumentUploadResponse(document=DocumentResponse.from_model(doc), chunks_indexed=indexed)
    )


@router.get("/documents", response_model=ApiResponse[list[DocumentResponse]])
def list_documents(
    group_id: str | None = Query(default=None),
    rag_key: str | None = Query(default=None),
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[DocumentResponse]]:
    docs = RagService(session).list_documents(user, group_id, rag_key)
    return ApiResponse.ok([DocumentResponse.from_model(d) for d in docs])


@router.delete("/documents/{doc_id}", response_model=ApiResponse[None])
def delete_document(
    doc_id: int, user: User = Depends(get_current_user), session: Session = Depends(get_session)
) -> ApiResponse[None]:
    RagService(session).delete_document(user, doc_id)
    return ApiResponse.ok(None)


# ── 검색 ──
@router.post("/search", response_model=ApiResponse[list[SearchResultItem]])
def search(
    req: SearchRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[SearchResultItem]]:
    results = RagService(session).search(user, req)
    return ApiResponse.ok([SearchResultItem(**r) for r in results])


# 교차-그룹 검색 (ADR-0039 A4b) — 접근 가능한 모든 그룹을 가로지름. rag:manage 불요(접근 그룹만).
@router.post("/search/accessible", response_model=ApiResponse[list[SearchResultItem]])
def search_accessible(
    req: AccessibleSearchRequest,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[SearchResultItem]]:
    results = RagService(session).search_accessible(user, req.query, limit=req.limit)
    return ApiResponse.ok([SearchResultItem(**r) for r in results])
