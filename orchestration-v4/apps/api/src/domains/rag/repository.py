"""rag 도메인 영속 계층 (ADR-0012). 그룹/키/문서는 ORM, 임베딩(vector)은 raw SQL."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlmodel import Session, select

from src.core.tenant import current_tenant_id, current_tenant_id_optional
from src.domains.rag.model import Document, RagGroupConfig, RagKeyConfig, RagType


def _vec_literal(vec: list[float]) -> str:
    return "[" + ",".join(map(str, vec)) + "]"


class RagRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def _scoped(self, stmt, model):
        """요청 테넌트 컨텍스트가 있으면 tenant_id로 필터(ADR-0038 §A / ADR-0037 §A5).
        컨텍스트 없는 워커·기동은 무필터 — 요청 경로만 스코프(assistant·llm_resource 동형)."""
        tid = current_tenant_id_optional()
        return stmt.where(model.tenant_id == tid) if tid is not None else stmt

    def _tenant_ok(self, obj) -> bool:
        """단건 조회 테넌트 검증(ADR-0038 §C) — 컨텍스트 있으면 tenant_id 일치 필수(IDOR 차단)."""
        tid = current_tenant_id_optional()
        return obj is not None and (tid is None or obj.tenant_id == tid)

    # ── 그룹 ──
    def create_group(self, group: RagGroupConfig) -> RagGroupConfig:
        self.session.add(group)
        self.session.commit()
        self.session.refresh(group)
        return group

    def get_group(self, group_id: str) -> RagGroupConfig | None:
        obj = self.session.get(RagGroupConfig, group_id)
        return obj if self._tenant_ok(obj) else None

    def find_group(self, user_id: int, name: str) -> RagGroupConfig | None:
        """소유자+이름으로 그룹 config 조회 (UNIQUE(user_id, name)). 문서 수집 시 group_id 해석용(ADR-0039)."""
        stmt = self._scoped(select(RagGroupConfig), RagGroupConfig).where(
            RagGroupConfig.user_id == user_id, RagGroupConfig.name == name
        )
        return self.session.exec(stmt).first()

    def list_groups(self, user_id: int) -> list[RagGroupConfig]:
        # admin 카탈로그 — managed 그룹만(ADR-0039). 프로젝트 전용(managed=false)은 제외.
        return list(
            self.session.exec(
                self._scoped(select(RagGroupConfig), RagGroupConfig)
                .where(RagGroupConfig.user_id == user_id, RagGroupConfig.managed.is_(True))
                .order_by(RagGroupConfig.created_at.desc())
            ).all()
        )

    def save_group(self, group: RagGroupConfig) -> RagGroupConfig:
        group.updated_at = datetime.utcnow()
        self.session.add(group)
        self.session.commit()
        self.session.refresh(group)
        return group

    def delete_group(self, group: RagGroupConfig) -> None:
        self.session.delete(group)
        self.session.commit()

    # ── 키 ──
    def create_key(self, key: RagKeyConfig) -> RagKeyConfig:
        self.session.add(key)
        self.session.commit()
        self.session.refresh(key)
        return key

    def get_key(self, key_id: str) -> RagKeyConfig | None:
        obj = self.session.get(RagKeyConfig, key_id)
        return obj if self._tenant_ok(obj) else None

    def list_keys(self, user_id: int, rag_group: str | None = None) -> list[RagKeyConfig]:
        stmt = self._scoped(select(RagKeyConfig), RagKeyConfig)
        stmt = stmt.where(RagKeyConfig.user_id == user_id)
        if rag_group is not None:
            stmt = stmt.where(RagKeyConfig.rag_group == rag_group)
        return list(self.session.exec(stmt.order_by(RagKeyConfig.created_at.desc())).all())

    def save_key(self, key: RagKeyConfig) -> RagKeyConfig:
        key.updated_at = datetime.utcnow()
        self.session.add(key)
        self.session.commit()
        self.session.refresh(key)
        return key

    def delete_key(self, key: RagKeyConfig) -> None:
        self.session.delete(key)
        self.session.commit()

    # ── 문서 ──
    def create_document(self, doc: Document) -> Document:
        self.session.add(doc)
        self.session.commit()
        self.session.refresh(doc)
        return doc

    def get_document(self, doc_id: int) -> Document | None:
        obj = self.session.get(Document, doc_id)
        return obj if self._tenant_ok(obj) else None

    def list_documents(
        self, *, rag_group: str | None = None, rag_key: str | None = None, user_id: int | None = None
    ) -> list[Document]:
        stmt = self._scoped(select(Document), Document)
        if rag_group is not None:
            stmt = stmt.where(Document.rag_group == rag_group)
        if rag_key is not None:
            stmt = stmt.where(Document.rag_key == rag_key)
        if user_id is not None:
            stmt = stmt.where(Document.user_id == user_id)
        return list(self.session.exec(stmt.order_by(Document.created_at.desc())).all())

    def list_documents_owned_or_shared(
        self, *, rag_group: str, owner_id: int, rag_key: str | None = None
    ) -> list[Document]:
        """그룹 소유자의 사유 문서 + 공유(user_id NULL) 문서 (ADR-0038 §G owner-scope).

        이름(rag_group)만으로 조인하면 같은 테넌트의 **타 사용자 동명 그룹** 사유 문서까지
        섞인다(UNIQUE는 user_id,name뿐). 소유자 사유 + 공유분으로 한정해 충돌 누출·오산을 막는다.
        """
        stmt = self._scoped(select(Document), Document).where(Document.rag_group == rag_group)
        if rag_key is not None:
            stmt = stmt.where(Document.rag_key == rag_key)
        stmt = stmt.where((Document.user_id == owner_id) | (Document.user_id.is_(None)))
        return list(self.session.exec(stmt.order_by(Document.created_at.desc())).all())

    def delete_document(self, doc: Document) -> None:
        self.delete_embeddings_by_doc(doc.id)
        self.session.delete(doc)
        self.session.commit()

    # ── 카운트 ──
    def count_keys_in_group(self, user_id: int, group_name: str) -> int:
        return len(self.list_keys(user_id, rag_group=group_name))

    def count_docs_in_group(self, rag_group: str) -> int:
        return len(self.list_documents(rag_group=rag_group))

    def count_docs_in_group_owned(self, owner_id: int, rag_group: str) -> int:
        """그룹 표시용 doc_count — 소유자 사유 + 공유분 (ADR-0038 §G owner-scope)."""
        return len(self.list_documents_owned_or_shared(rag_group=rag_group, owner_id=owner_id))

    def count_docs_in_key(self, rag_key: str) -> int:
        return len(self.list_documents(rag_key=rag_key))

    # ── 임베딩 (raw SQL / pgvector) ──
    def insert_embeddings(
        self,
        *,
        doc_id: int,
        rag_key: str,
        rag_group: str,
        rag_type: str,
        chunks: list[str],
        vectors: list[list[float]],
        start_index: int = 0,
        rag_group_id: str | None = None,
    ) -> int:
        # rag_embedding은 ORM 모델이 없어 before_flush 스탬프 대상이 아니다(raw SQL). tenant_id를
        # 명시 주입한다(ADR-0037 §A5 — tenant_id NOT NULL). ingest는 요청 경로라 컨텍스트 존재.
        # rag_group_id(ADR-0039)도 명시 스탬프 — A2에서 검색 조인 기준이 된다.
        tenant_id = current_tenant_id()
        inserted = 0
        for i, (chunk, vec) in enumerate(zip(chunks, vectors, strict=False)):
            self.session.execute(
                text(
                    "INSERT INTO llmonl.rag_embedding "
                    "(tenant_id, doc_id, rag_key, rag_group, rag_group_id, rag_type, chunk_index, content, "
                    "embedding, created_at) "
                    "VALUES (:tenant_id, :doc_id, :rag_key, :rag_group, :rag_group_id, :rag_type, :chunk_index, "
                    ":content, CAST(:embedding AS vector), NOW())"
                ),
                {
                    "tenant_id": tenant_id,
                    "doc_id": doc_id,
                    "rag_key": rag_key,
                    "rag_group": rag_group,
                    "rag_group_id": rag_group_id,
                    "rag_type": rag_type,
                    "chunk_index": start_index + i,
                    "content": chunk,
                    "embedding": _vec_literal(vec),
                },
            )
            inserted += 1
        self.session.commit()
        return inserted

    def delete_embeddings_by_doc(self, doc_id: int) -> None:
        self.session.execute(
            text("DELETE FROM llmonl.rag_embedding WHERE doc_id = :doc_id"), {"doc_id": doc_id}
        )
        self.session.commit()

    def vector_search_group(
        self,
        *,
        rag_group: str,
        query_vector: list[float],
        limit: int = 5,
        user_id: int | None = None,
        visible_to: int | None = None,
    ) -> list[dict[str, Any]]:
        """rag_group 내 유사 청크 검색 (pgvector 코사인). user_id 주면 소유 문서로 제한.

        테넌트 필터는 fail-closed(ADR-0038 §B) — current_tenant_id()가 미설정이면 예외로
        전역 검색을 막는다. 검색은 항상 요청 경로라 컨텍스트가 존재한다.

        visible_to를 주면 rag_type 가시성 분기(§B): `chatbot_shared`는 테넌트 전역, `user_isolated`는
        해당 사용자 소유 청크만 — 같은 테넌트 내 타인의 사유 지식이 검색/챗 주입에 섞이지 않게 한다.
        """
        where = "re.rag_group = :rag_group AND re.tenant_id = :tid"
        params: dict[str, Any] = {
            "rag_group": rag_group,
            "tid": current_tenant_id(),
            "q": _vec_literal(query_vector),
            "limit": limit,
        }
        if user_id is not None:
            where += " AND d.user_id = :user_id"
            params["user_id"] = user_id
        if visible_to is not None:
            where += " AND (re.rag_type <> :iso_type OR d.user_id = :visible_to)"
            params["iso_type"] = str(RagType.USER_ISOLATED)
            params["visible_to"] = visible_to
        rows = self.session.execute(
            text(
                "SELECT re.id, re.doc_id, re.rag_key, re.rag_group, d.filename, re.content, "
                "re.chunk_index, 1 - (re.embedding <=> CAST(:q AS vector)) AS similarity "
                "FROM llmonl.rag_embedding re "
                "JOIN llmonl.document d ON re.doc_id = d.id "
                f"WHERE {where} "
                "ORDER BY re.embedding <=> CAST(:q AS vector) "
                "LIMIT :limit"
            ),
            params,
        ).all()
        return [
            {
                "id": r[0],
                "doc_id": r[1],
                "rag_key": r[2],
                "rag_group": r[3],
                "filename": r[4],
                "content": r[5],
                "chunk_index": r[6],
                "similarity": float(r[7]),
            }
            for r in rows
        ]
