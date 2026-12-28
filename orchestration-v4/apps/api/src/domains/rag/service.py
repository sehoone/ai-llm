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
        """그룹 소유자 기준 카운트 (ADR-0038 §G owner-scope) — 타 사용자 동명 그룹 혼입 제외."""
        return (
            self.repo.count_keys_in_group(g.user_id, g.name),
            self.repo.count_docs_in_group_owned(g.user_id, g.name),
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
            user_id=user.id, rag_key=rag_key, rag_group=group.name,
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
        """소유자/공유 수신자가 보는 그룹 문서 — owner-pinned (ADR-0038 §G).

        get_accessible_group로 접근을 가드한 뒤, 그룹 소유자의 문서(+공유분)만 반환한다. 이름이
        아닌 소유자 기준이라 타 사용자 동명 그룹 문서가 섞이지 않는다(충돌 누출 차단).
        """
        g = self.get_accessible_group(group_id, user)
        return self.repo.list_documents_owned_or_shared(rag_group=g.name, owner_id=g.user_id)

    def list_group_shares(self, group_id: str, user: User) -> list[ResourceGrant]:
        self._owned_group(group_id, user)  # 소유자·SYSADMIN만 공유 편집·조회
        return self.sharing.list_shares(group_id)

    def set_group_shares(
        self, group_id: str, user: User, grants: list[GrantInput]
    ) -> list[ResourceGrant]:
        self._owned_group(group_id, user)
        return self.sharing.set_shares(user, group_id, grants)

    # ── 키 ──
    def list_keys(self, user: User, rag_group: str | None = None) -> list[tuple[RagKeyConfig, int]]:
        return [(k, self.repo.count_docs_in_key(k.rag_key)) for k in self.repo.list_keys(user.id, rag_group)]

    def list_group_keys(self, user: User, group_id: str) -> list[tuple[RagKeyConfig, int]]:
        g = self._owned_group(group_id, user)
        return self.list_keys(user, rag_group=g.name)

    def create_key(self, user: User, req: KeyCreateRequest) -> RagKeyConfig:
        k = RagKeyConfig(
            user_id=user.id,
            rag_key=req.rag_key,
            rag_group=req.rag_group,
            description=req.description,
            rag_type=req.rag_type or _DEFAULT_RAG_TYPE,
        )
        return self.repo.create_key(k)

    def update_key(self, user: User, key_id: str, req: KeyUpdateRequest) -> RagKeyConfig:
        k = self._owned_key(key_id, user)
        if req.rag_group is not None:
            k.rag_group = req.rag_group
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
        # 그룹 config를 소유자+이름으로 해석해 group_id를 스탬프(ADR-0039). 없으면 None(A2에서 강화).
        grp = self.repo.find_group(user.id, req.rag_group)
        group_id = grp.id if grp is not None else None
        doc = self.repo.create_document(
            Document(
                user_id=user.id if rag_type == RagType.USER_ISOLATED else None,
                rag_key=req.rag_key,
                rag_group=req.rag_group,
                rag_group_id=group_id,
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
                rag_group=req.rag_group,
                rag_group_id=group_id,
                rag_type=rag_type,
                chunks=batch,
                vectors=vectors,
                start_index=i,
            )
        return doc, indexed

    def list_documents(self, user: User, rag_group: str | None, rag_key: str | None) -> list[Document]:
        # 데이터 스코핑: 일반 사용자는 본인 문서만, 관리자는 전체.
        # 공유 문서(user_id NULL)는 관리자 영역 — 일반 사용자 관리 목록엔 노출하지 않는다.
        scope = None if user.role.is_admin else user.id
        return self.repo.list_documents(rag_group=rag_group, rag_key=rag_key, user_id=scope)

    def list_group_documents(self, rag_group: str, rag_key: str) -> list[Document]:
        """상위 인가가 끝난 호출자(프로젝트 공유 멤버 등)용 그룹/키 문서 목록 (ADR-0038 §F).

        user_id를 무시하고 그룹/키로만 스코프 — 프로젝트 지식 read-through(ADR-0037 §279).
        프로젝트 rag_group은 project_<id>로 전역 고유라 이름 충돌 누출이 없다. 테넌트 경계는
        repo의 _scoped가 강제한다. (일반 카탈로그 조회는 list_documents를 쓸 것.)
        """
        return self.repo.list_documents(rag_group=rag_group, rag_key=rag_key)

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
        # user_isolated는 소유자에게만, chatbot_shared는 테넌트 전역 (ADR-0038 §B).
        return self.repo.vector_search_group(
            rag_group=req.rag_group, query_vector=qv, limit=req.limit, visible_to=user.id
        )

    def rag_context(self, user: User, rag_group: str, query: str, *, limit: int = 3) -> str:
        """chat 사전 주입용 컨텍스트. 검색된 상위 청크를 합친다.

        임베딩 미설정·검색 실패는 **빈 문자열**로 흘려보낸다(RAG는 선택적 — chat을 막지 않음).
        """
        try:
            cfg = self._embedding_config()
            qv = embed_query(query, cfg)
            results = self.repo.vector_search_group(
                rag_group=rag_group, query_vector=qv, limit=limit, visible_to=user.id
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
