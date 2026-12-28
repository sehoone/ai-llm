"""project 도메인 서비스 (ADR-0021).

도메인 책임(ADR-0005): HTTP 경계·인가·관계형 영속. 대화는 chat 스택(ChatService), 지식은
rag(RagService)에 위임 — 프로젝트는 이 둘을 묶는 컨테이너일 뿐 새 AI 연산을 두지 않는다.

- 대화: `chat_session.project_id`로 소속. 생성/삭제는 ChatService에 위임(첨부 정리 포함).
- 지식: 프로젝트 전용 `rag_group`/`rag_key`(1:1)로 rag 문서를 스코핑. 업로드·목록·삭제는 RagService.
"""

from __future__ import annotations

import uuid

from fastapi import HTTPException
from sqlmodel import Session

from src.domains.access.model import ResourceGrant, ResourceType
from src.domains.access.schema import GrantInput
from src.domains.access.sharing import PersonalSharing
from src.domains.auth.dependencies import assert_owner_or_admin
from src.domains.chat.model import ChatSession
from src.domains.chat.service import ChatService
from src.domains.project.model import Project
from src.domains.project.repository import ProjectRepository
from src.domains.project.schema import ProjectCreateRequest, ProjectUpdateRequest
from src.domains.rag.model import Document, RagType
from src.domains.rag.schema import DocumentUploadRequest
from src.domains.rag.service import RagService
from src.domains.skill.service import SkillService
from src.domains.user.model import User

# 프로젝트 지식 문서는 소유자 전용(ADR-0020 §3) — rag user_isolated 타입으로 격리.
_PROJECT_RAG_TYPE = RagType.USER_ISOLATED


class ProjectService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = ProjectRepository(session)
        self.sharing = PersonalSharing(session, ResourceType.PROJECT)

    # ── CRUD ──
    def create(self, user: User, req: ProjectCreateRequest) -> Project:
        pid = str(uuid.uuid4())
        # 전용 지식베이스 프로비저닝(프로젝트당 1:1). config-backed(ADR-0039 §B) — group_id로 묶음.
        # managed=false라 admin /rag-documents 카탈로그엔 노출되지 않는다.
        rag = RagService(self.session)
        rag_key = f"project_{uuid.uuid4().hex}"
        grp = rag.provision_group(
            user, name=f"project_{pid}", managed=False, description=f"Project: {req.name}"
        )
        rag.provision_key(user, group=grp, rag_key=rag_key, rag_type=_PROJECT_RAG_TYPE)
        p = Project(
            id=pid,
            user_id=user.id,
            name=req.name,
            description=req.description,
            instructions=req.instructions or "",
            rag_key=rag_key,
            rag_group_id=grp.id,
            icon=req.icon or "folder",
            color=req.color or "#6366f1",
        )
        return self.repo.create(p)

    def list_projects(self, user: User) -> list[Project]:
        return self.repo.list_by_user(user.id)

    def get_owned(self, project_id: str, user: User) -> Project:
        p = self.repo.get(project_id)
        if p is None:
            raise HTTPException(status_code=404, detail="Project not found")
        assert_owner_or_admin(p.user_id, user, detail="Not your project")
        return p

    # ── 개인 공유 (ADR-0037 §C) — 소유자 자동 접근 + resource_grant 공유 ──
    def get_accessible(self, project_id: str, user: User) -> Project:
        """소유자 또는 공유받은(view+) 사용자면 조회 허용 — 상세·지식·세션 열람(IDOR 가드)."""
        p = self.repo.get(project_id)
        if p is None:
            raise HTTPException(status_code=404, detail="Project not found")
        self.sharing.assert_read(user, project_id, p.user_id)
        return p

    def list_shared(self, user: User) -> list[Project]:
        """나에게 공유된 프로젝트(소유 제외) — 'Shared with me'."""
        out: list[Project] = []
        for pid in self.sharing.shared_in_ids(user):
            p = self.repo.get(pid)
            if p is not None and p.user_id != user.id:
                out.append(p)
        return out

    def list_shares(self, project_id: str, user: User) -> list[ResourceGrant]:
        self.get_owned(project_id, user)  # 소유자·SYSADMIN만 공유 편집·조회
        return self.sharing.list_shares(project_id)

    def set_shares(
        self, project_id: str, user: User, grants: list[GrantInput]
    ) -> list[ResourceGrant]:
        self.get_owned(project_id, user)
        return self.sharing.set_shares(user, project_id, grants)

    def update(self, project_id: str, user: User, req: ProjectUpdateRequest) -> Project:
        p = self.get_owned(project_id, user)
        for key, value in req.model_dump(exclude_unset=True).items():
            setattr(p, key, value)
        return self.repo.save(p)

    async def delete(self, project_id: str, user: User) -> None:
        p = self.get_owned(project_id, user)
        # 소속 대화 연쇄 삭제(첨부·승인·메시지·체크포인트 정리는 ChatService가 수행 — async).
        chat = ChatService(self.session)
        for s in self.repo.list_sessions(p.id):
            await chat.delete_session(s.id, user)
        # 지식 문서 연쇄 삭제 (group_id 기준 — ADR-0039).
        rag = RagService(self.session)
        if p.rag_group_id:
            for doc in rag.list_documents(user, p.rag_group_id, p.rag_key):
                rag.delete_document(user, doc.id)
        # 기본 활성 스킬 매핑 정리 — 스킬 자체는 공유 자원이라 보존.
        self.repo.set_skill_ids(p.id, [])
        self.sharing.purge(p.id)  # 공유 grant 정리(§C)
        self.repo.delete(p)

    # ── 기본 활성 스킬 (ADR-0024 §4) ──
    def get_skill_ids(self, project_id: str, user: User) -> list[str]:
        self.get_owned(project_id, user)
        return self.repo.list_skill_ids(project_id)

    def set_skill_ids(self, project_id: str, user: User, skill_ids: list[str]) -> list[str]:
        """기본 활성 스킬 교체. 사용자 소유 스킬만 허용(순서·중복 제거). 반환은 적용된 id."""
        self.get_owned(project_id, user)
        owned = {s.id for s in SkillService(self.session).list_skills(user)}
        seen: set[str] = set()
        valid = [sid for sid in skill_ids if sid in owned and not (sid in seen or seen.add(sid))]
        self.repo.set_skill_ids(project_id, valid)
        return valid

    # ── 소속 대화 ──
    def list_sessions(self, project_id: str, user: User) -> list[ChatSession]:
        self.get_owned(project_id, user)
        return self.repo.list_sessions(project_id)

    def create_session(self, project_id: str, user: User, title: str | None) -> ChatSession:
        self.get_owned(project_id, user)
        return ChatService(self.session).create_session(user, title, project_id=project_id)

    # ── 지식 (rag 재사용) ──
    def list_knowledge(self, project_id: str, user: User) -> list[Document]:
        # 공유 멤버 read-through (ADR-0037 §279 / ADR-0038 §F): 프로젝트 접근자면 소유 여부와
        # 무관하게 지식 열람. 프로젝트 전용 그룹(rag_group_id)으로 조회 — group_id 정밀(ADR-0039).
        p = self.get_accessible(project_id, user)
        if not p.rag_group_id:
            return []
        return RagService(self.session).list_group_documents(p.rag_group_id)

    def add_knowledge(self, project_id: str, user: User, filename: str, content: str) -> Document:
        p = self.get_owned(project_id, user)
        if not p.rag_group_id:
            raise HTTPException(
                status_code=409, detail="프로젝트 지식베이스가 프로비저닝되지 않았습니다."
            )
        req = DocumentUploadRequest(
            rag_key=p.rag_key,
            group_id=p.rag_group_id,
            rag_type=_PROJECT_RAG_TYPE,
            filename=filename,
            content=content,
        )
        doc, _indexed = RagService(self.session).ingest_document(user, req)
        return doc

    def delete_knowledge(self, project_id: str, user: User, doc_id: int) -> None:
        self.get_owned(project_id, user)
        RagService(self.session).delete_document(user, doc_id)
