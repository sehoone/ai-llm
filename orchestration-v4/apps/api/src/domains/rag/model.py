"""rag 도메인 테이블 (ADR-0012 §3). schema: llmonl.

- `rag_group_config` / `rag_key_config`: UI 그룹·키 메타.
- `document`: 업로드 원문.
- `rag_embedding`(vector 1536)은 raw SQL로만 다루므로 ORM 모델을 두지 않는다(pgvector 타입 — repository).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from pydantic import NaiveDatetime
from sqlmodel import Field, SQLModel


class RagType(StrEnum):
    """지식 격리 타입 (ADR-0038 §E). 격리 판정의 단일 기준 — user_id는 소유자 기록용.

    - USER_ISOLATED: 소유자 + §F grant 접근자만 (프로젝트 지식 포함).
    - CHATBOT_SHARED: 테넌트 전역 (기본).
    (과거 검색전용 타입은 §E로 제거 — 레거시 행은 chatbot_shared로 이관.)
    """

    USER_ISOLATED = "user_isolated"
    CHATBOT_SHARED = "chatbot_shared"


def _uuid() -> str:
    return str(uuid.uuid4())


class RagGroupConfig(SQLModel, table=True):
    __tablename__ = "rag_group_config"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    user_id: int = Field(index=True)
    name: str = Field(index=True)
    description: str | None = Field(default=None)
    color: str = Field(default="#6366f1")
    # ADR-0039: true=admin 저작 지식베이스(목록·공유 대상), false=시스템 프로비저닝(프로젝트 전용, 목록 제외).
    managed: bool = Field(default=True)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class RagKeyConfig(SQLModel, table=True):
    __tablename__ = "rag_key_config"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    user_id: int = Field(index=True)
    rag_key: str = Field(index=True)
    rag_group: str = Field(index=True)
    description: str | None = Field(default=None)
    rag_type: str = Field(default="chatbot_shared")
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)


class Document(SQLModel, table=True):
    __tablename__ = "document"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    tenant_id: str | None = Field(default=None, index=True)  # ADR-0037 §A5
    user_id: int | None = Field(default=None, index=True)  # NULL = chatbot_shared
    rag_key: str = Field(index=True)
    rag_group: str = Field(index=True)  # 비권위 라벨(ADR-0039) — 조인/스코프는 rag_group_id
    # ADR-0039: 그룹 참조 컬럼(논리 FK, DB 제약 없음). A2에서 조인/스코프 기준으로 전환.
    rag_group_id: str | None = Field(default=None, index=True)
    rag_type: str
    filename: str
    content: str
    doc_metadata: str | None = Field(default=None)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
