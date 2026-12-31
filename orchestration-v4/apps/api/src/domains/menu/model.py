"""menu 도메인 모델 (ADR-0037 §H). schema: llmonl.

공통 템플릿(플랫폼 전역) — tenant_id 없음. 전 테넌트 동일 트리, 노출만 capability로 달라진다.
`required_capability`는 Capability(§B1) 참조 문자열(NULL=게이트 없음). `path`는 등록 라우트,
`icon`은 lucide 이름 문자열(프론트가 컴포넌트로 매핑). `is_system`=코어 메뉴(삭제·path 변경 금지).
"""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import NaiveDatetime
from sqlmodel import Field, SQLModel


def _uuid() -> str:
    return str(uuid.uuid4())


class Menu(SQLModel, table=True):
    __tablename__ = "menu"
    __table_args__ = {"schema": "llmonl"}

    id: str = Field(default_factory=_uuid, primary_key=True)
    parent_id: str | None = Field(default=None, index=True)  # 자기참조. NULL=최상위 그룹
    title: str
    description: str | None = Field(default=None)  # 메뉴 용도 설명(사이드바 tooltip·§H3)
    path: str | None = Field(default=None)  # 라우트 경로. 그룹(헤더)이면 NULL
    icon: str | None = Field(default=None)  # lucide 아이콘 이름
    sort_order: int = Field(default=0)
    required_capability: str | None = Field(default=None)  # Capability 참조. NULL=전원
    is_system: bool = Field(default=False)
    enabled: bool = Field(default=True)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)
