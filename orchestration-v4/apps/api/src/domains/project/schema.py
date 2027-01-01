"""project 도메인 DTO (ADR-0021). 비스트림 응답은 라우터에서 `ApiResponse[T]`로 감싼다."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from src.domains.project.model import Project


class ProjectCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    instructions: str = Field(default="")
    icon: str | None = None
    color: str | None = None


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    instructions: str | None = None
    icon: str | None = None
    color: str | None = None


class ProjectResponse(BaseModel):
    id: str
    user_id: int
    name: str
    description: str | None
    instructions: str
    rag_key: str
    rag_group_id: str | None  # ADR-0039 — 전용 그룹 id (이름 컬럼 드롭)
    icon: str
    color: str
    created_at: datetime
    updated_at: datetime | None

    @classmethod
    def from_model(cls, p: Project) -> "ProjectResponse":
        return cls(
            id=p.id,
            user_id=p.user_id,
            name=p.name,
            description=p.description,
            instructions=p.instructions,
            rag_key=p.rag_key,
            rag_group_id=p.rag_group_id,
            icon=p.icon,
            color=p.color,
            created_at=p.created_at,
            updated_at=p.updated_at,
        )


class ProjectSessionResponse(BaseModel):
    """프로젝트 소속 대화(세션) — chat_session 투영. id는 외부 식별자 public_id(uuid)."""

    id: str
    title: str


class ProjectKnowledgeItem(BaseModel):
    id: int
    filename: str


class KnowledgeUploadRequest(BaseModel):
    filename: str = Field(min_length=1)
    content: str = Field(min_length=1)


class ProjectSkillsRequest(BaseModel):
    """프로젝트 기본 활성 스킬 전체 교체. 순서가 합성 우선순위."""

    skill_ids: list[str] = Field(default_factory=list)
