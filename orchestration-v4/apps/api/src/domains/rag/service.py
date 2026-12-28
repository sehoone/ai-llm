"""rag 도메인 서비스 (ADR-0012). 수집·검색·그룹/키 CRUD.

AI 연산(청킹·임베딩)은 engine/rag에 위임. 임베딩 provider 설정은 embedding 타입 llm_resource를
해석해 `LlmConfig`로 주입(ADR-0005 — engine은 DB 미조회).
"""

from __future__ import annotations

import logging

from fastapi import HTTPException
from sqlmodel import Session

from src.core.tenant import has_capability
from src.domains.access.model import Capability, ResourceGrant, ResourceType
from src.domains.access.schema import GrantInput
from src.domains.access.sharing import PersonalSharing
from src.domains.auth.dependencies import assert_owner_or_admin
from src.domains.llm_resource.repository import LlmResourceRepository
from src.domains.rag.model import Document, RagGroupConfig, RagKeyConfig, RagType
from src.domains.rag.repository import RagRepository
from src.domains.rag.schema import (
    DocumentUploadRequest,
    GroupCreateRequest,
    GroupUpdateRequest,
    KeyCreateRequest,
    KeyUpdateRequest,
    SearchRequest,
)
from src.domains.user.model import User
from src.engine.llm.config import LlmConfig
from src.engine.rag import chunk_text, embed_query, embed_texts

logger = logging.getLogger(__name__)

_EMBED_BATCH = 16
_DEFAULT_RAG_TYPE = RagType.CHATBOT_SHARED


class RagService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = RagRepository(session)
        # 그룹 단위 개인 공유 (ADR-0038 §F) — grant 모델 재사용. resource_id = RagGroupConfig.id.
        self.sharing = PersonalSharing(session, ResourceType.RAG_GROUP)

    # ── 임베딩 설정 해석 ──
    def _embedding_config(self) -> LlmConfig:
        resources = [r for r in LlmResourceRepository(self.session).list_by_type("embedding") if r.is_active]
        if not resources:
            raise HTTPException(
                status_code=400,
                detail="이 테넌트에 활성 embedding 리소스가 없습니다. LLM 리소스에 embedding 타입을 추가하세요.",
            )
        r = sorted(resources, key=lambda x: x.priority, reverse=True)[0]
        model = r.deployment_name if r.provider == "azure" else (r.model_name or r.name)
        return LlmConfig(
            provider=r.provider,
            model=model or r.name,
            api_key=r.api_key or None,
            api_base=r.api_base or None,
            api_version=r.api_version or None,
        )

    # ── 그룹 ──
    def list_groups(self, user: User) -> list[tuple[RagGroupConfig, int, int]]:
        out: list[tuple[RagGroupConfig, int, int]] = []
        for g in self.repo.list_groups(user.id):
            out.append((g, *self.group_counts_for(g)))
        return out

    def create_group(self, user: User, req: GroupCreateRequest) -> RagGroupConfig:
        g = RagGroupConfig(
            user_id=user.id, name=req.name, description=req.description, color=req.color or "#6366f1"
        )
        return self.repo.create_group(g)

    def update_group(self, user: User, group_id: str, req: GroupUpdateRequest) -> RagGroupConfig:
        g = self._owned_group(group_id, user)
        if req.name is not None:
            g.name = req.name
        if req.description is not None:
            g.description = req.description
        if req.color is not None:
            g.color = req.color
        return self.repo.save_group(g)

    def delete_group(self, user: User, group_id: str) -> None:
        g = self._owned_group(group_id, user)
        self.sharing.purge(group_id)  # 공유 grant 정리 (ADR-0038 §F)
        self.repo.delete_group(g)

    def group_counts(self, user: User, g: RagGroupConfig) -> tuple[int, int]:
        return self.group_counts_for(g)

    def group_counts_for(self, g: RagGroupConfig) -> tuple[int, int]:
        """그룹 카운트 — doc_count는 group_id 정밀 집계(ADR-0039 §D). 동명 충돌 없음."""
        return (
            self.repo.count_keys_in_group(g.user_id, g.id),
            self.repo.count_docs_in_group_id(g.id),
        )

    # ── 프로비저닝 (ADR-0039 §B) — 상위 리소스(프로젝트 등)가 전용 그룹/키 생성 ──
    def provision_group(
        self, user: User, *, name: str, managed: bool, description: str | None = None,
        color: str | None = None,
    ) -> RagGroupConfig:
        """시스템/상위 리소스용 그룹 생성. managed=false면 admin 카탈로그에서 제외(ADR-0039 §A)."""
        g = RagGroupConfig(
            user_id=user.id, name=name, description=description,
            color=color or "#6366f1", managed=managed,
        )
        return self.repo.create_group(g)

    def provision_key(
        self, user: User, *, group: RagGroupConfig, rag_key: str, rag_type: RagType,
        description: str | None = None,
    ) -> RagKeyConfig:
        k = RagKeyConfig(
            user_id=user.id, rag_key=rag_key, group_id=group.id,
            description=description, rag_type=rag_type,
        )
        return self.repo.create_key(k)

    # ── 그룹 개인 공유 (ADR-0038 §F) — 소유자 자동 접근 + resource_grant 공유 ──
    def get_accessible_group(self, group_id: str, user: User) -> RagGroupConfig:
        """소유자 또는 공유받은(view+) 사용자면 조회 허용 (IDOR 가드)."""
        g = self.repo.get_group(group_id)
        if g is None:
            raise HTTPException(status_code=404, detail="RAG group not found")
        self.sharing.assert_read(user, group_id, g.user_id)
        return g

    def list_shared_groups(self, user: User) -> list[RagGroupConfig]:
        """나에게 공유된 그룹(소유 제외) — 'Shared with me'."""
        out: list[RagGroupConfig] = []
        for gid in self.sharing.shared_in_ids(user):
            g = self.repo.get_group(gid)
            if g is not None and g.user_id != user.id:
                out.append(g)
        return out

    def list_accessible_group_documents(self, group_id: str, user: User) -> list[Document]:
        """소유자/공유 수신자가 보는 그룹 문서 (ADR-0039 §D).

        get_accessible_group로 접근을 가드한 뒤 group_id로 문서를 조회한다. group_id가 정밀하므로
        타 사용자 동명 그룹 문서가 섞이지 않는다(owner-pin 불필요).
        """
        g = self.get_accessible_group(group_id, user)
        return self.repo.list_documents_in_group(g.id)

    def list_group_shares(self, group_id: str, user: User) -> list[ResourceGrant]:
        self._owned_group(group_id, user)  # 소유자·SYSADMIN만 공유 편집·조회
        return self.sharing.list_shares(group_id)

    def set_group_shares(
        self, group_id: str, user: User, grants: list[GrantInput]
    ) -> list[ResourceGrant]:
        self._owned_group(group_id, user)
        return self.sharing.set_shares(user, group_id, grants)

    # ── 키 ──
    def list_keys(self, user: User, group_id: str | None = None) -> list[tuple[RagKeyConfig, int]]:
        return [(k, self.repo.count_docs_in_key(k.rag_key)) for k in self.repo.list_keys(user.id, group_id)]

    def list_group_keys(self, user: User, group_id: str) -> list[tuple[RagKeyConfig, int]]:
        g = self._owned_group(group_id, user)
        return self.list_keys(user, group_id=g.id)

    def create_key(self, user: User, req: KeyCreateRequest) -> RagKeyConfig:
        self._owned_group(req.group_id, user)  # 그룹 소유·테넌트 검증 (ADR-0039)
        k = RagKeyConfig(
            user_id=user.id,
            rag_key=req.rag_key,
            group_id=req.group_id,
            description=req.description,
            rag_type=req.rag_type or _DEFAULT_RAG_TYPE,
        )
        return self.repo.create_key(k)

    def update_key(self, user: User, key_id: str, req: KeyUpdateRequest) -> RagKeyConfig:
        k = self._owned_key(key_id, user)
        if req.group_id is not None:
            self._owned_group(req.group_id, user)
            k.group_id = req.group_id
        if req.description is not None:
            k.description = req.description
        if req.rag_type is not None:
            k.rag_type = req.rag_type
        return self.repo.save_key(k)

    def delete_key(self, user: User, key_id: str, delete_docs: bool = False) -> None:
        k = self._owned_key(key_id, user)  # 테넌트·소유 검증 (get_key가 테넌트 체크, ADR-0038 §C)
        if delete_docs:
            # 연쇄 삭제는 테넌트 경계 내로 한정된다 — list_documents가 _scoped로 요청 테넌트만
            # 반환하므로(ADR-0038 §A·§I) 타 테넌트 문서가 삭제되지 않는다.
            for doc in self.repo.list_documents(rag_key=k.rag_key):
                self.repo.delete_document(doc)
        self.repo.delete_key(k)

    def key_doc_count(self, k: RagKeyConfig) -> int:
        return self.repo.count_docs_in_key(k.rag_key)

    # ── 문서 수집 ──
    def ingest_document(self, user: User, req: DocumentUploadRequest) -> tuple[Document, int]:
        rag_type = req.rag_type or _DEFAULT_RAG_TYPE
        # 관리 영역(테넌트 공유 지식) 업로드는 rag:manage 필요 (ADR-0038 §D).
        # user_isolated(개인·프로젝트 지식)는 소유 기반 — capability 불요.
        if rag_type == RagType.CHATBOT_SHARED and not has_capability(Capability.RAG_MANAGE):
            raise HTTPException(
                status_code=403, detail="공유 지식 업로드에는 'rag:manage' 권한이 필요합니다."
            )
        cfg = self._embedding_config()  # 임베딩 리소스 없으면 400 (수집 전 검증)
        # 그룹은 id로 식별(ADR-0039 A4). 존재·테넌트 검증 후 스탬프.
        if self.repo.get_group(req.group_id) is None:
            raise HTTPException(status_code=404, detail="RAG group not found")
        doc = self.repo.create_document(
            Document(
                user_id=user.id if rag_type == RagType.USER_ISOLATED else None,
                rag_key=req.rag_key,
                rag_group_id=req.group_id,
                rag_type=rag_type,
                filename=req.filename,
                content=req.content,
            )
        )
        chunks = chunk_text(req.content)
        indexed = 0
        for i in range(0, len(chunks), _EMBED_BATCH):
            batch = chunks[i : i + _EMBED_BATCH]
            vectors = embed_texts(batch, cfg)
            indexed += self.repo.insert_embeddings(
                doc_id=doc.id,
                rag_key=req.rag_key,
                rag_group_id=req.group_id,
                rag_type=rag_type,
                chunks=batch,
                vectors=vectors,
                start_index=i,
            )
        return doc, indexed

    def list_documents(self, user: User, group_id: str | None, rag_key: str | None) -> list[Document]:
        # 데이터 스코핑: 일반 사용자는 본인 문서만, 관리자는 전체.
        # 공유 문서(user_id NULL)는 관리자 영역 — 일반 사용자 관리 목록엔 노출하지 않는다.
        scope = None if user.role.is_admin else user.id
        return self.repo.list_documents(group_id=group_id, rag_key=rag_key, user_id=scope)

    def list_group_documents(self, group_id: str) -> list[Document]:
        """상위 인가가 끝난 호출자(프로젝트 공유 멤버 등)용 그룹 문서 목록 (ADR-0039 §D).

        user_id를 무시하고 group_id로만 스코프 — 프로젝트 지식 read-through(ADR-0037 §279).
        group_id가 정밀하므로 이름 충돌 없음. 테넌트 경계는 repo의 _scoped가 강제한다.
        """
        return self.repo.list_documents_in_group(group_id)

    def delete_document(self, user: User, doc_id: int) -> None:
        doc = self.repo.get_document(doc_id)
        if doc is None:
            raise HTTPException(status_code=404, detail="Document not found")
        # 공유 문서(user_id NULL)는 관리 영역 — rag:manage 필요 (ADR-0038 §D).
        # 개인 문서는 소유자 또는 관리자(rag:manage 보유)만.
        if doc.user_id is None:
            if not has_capability(Capability.RAG_MANAGE):
                raise HTTPException(
                    status_code=403, detail="공유 문서 삭제에는 'rag:manage' 권한이 필요합니다."
                )
        else:
            assert_owner_or_admin(doc.user_id, user, detail="Not your document")
        self.repo.delete_document(doc)

    # ── 검색 ──
    def search(self, user: User, req: SearchRequest) -> list[dict]:
        cfg = self._embedding_config()
        qv = embed_query(req.query, cfg)
        # group_id 기준 검색(ADR-0039 §E). user_isolated는 소유자만(ADR-0038 §B).
        return self.repo.vector_search_group(
            group_id=req.group_id, query_vector=qv, limit=req.limit, visible_to=user.id
        )

    def accessible_group_ids(self, user: User) -> list[str]:
        """사용자가 접근 가능한 그룹 id — 소유(managed) ∪ 공유받은 그룹 (ADR-0039 A4b)."""
        owned = {g.id for g in self.repo.list_groups(user.id)}
        return list(owned | self.sharing.shared_in_ids(user))

    def search_accessible(self, user: User, query: str, *, limit: int = 5) -> list[dict]:
        """접근 가능한 모든 그룹을 가로질러 검색 (ADR-0039 A4b / ADR-0038 §F 교차-그룹).

        rag_type 가시성(visible_to)·테넌트 스코프는 유지. 소비처(포털 UI)는 후속.
        """
        gids = self.accessible_group_ids(user)
        if not gids:
            return []
        cfg = self._embedding_config()
        qv = embed_query(query, cfg)
        return self.repo.vector_search_group(
            group_ids=gids, query_vector=qv, limit=limit, visible_to=user.id
        )

    def rag_context(self, user: User, group_id: str, query: str, *, limit: int = 3) -> str:
        """chat 사전 주입용 컨텍스트(ADR-0039 — group_id 기준). 검색된 상위 청크를 합친다.

        임베딩 미설정·검색 실패는 **빈 문자열**로 흘려보낸다(RAG는 선택적 — chat을 막지 않음).
        """
        try:
            cfg = self._embedding_config()
            qv = embed_query(query, cfg)
            results = self.repo.vector_search_group(
                group_id=group_id, query_vector=qv, limit=limit, visible_to=user.id
            )
        except Exception:
            logger.exception("rag_context_retrieval_failed")
            return ""
        return "\n\n".join(r["content"] for r in results if r.get("content"))

    # ── 소유권 ──
    def _owned_group(self, group_id: str, user: User) -> RagGroupConfig:
        g = self.repo.get_group(group_id)
        if g is None:
            raise HTTPException(status_code=404, detail="RAG group not found")
        assert_owner_or_admin(g.user_id, user, detail="Not your RAG group")
        return g

    def _owned_key(self, key_id: str, user: User) -> RagKeyConfig:
        k = self.repo.get_key(key_id)
        if k is None:
            raise HTTPException(status_code=404, detail="RAG key not found")
        assert_owner_or_admin(k.user_id, user, detail="Not your RAG key")
        return k
