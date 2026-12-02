"""assistant 도메인 서비스 (ADR-0033). admin 저작 독립 챗 서비스.

도메인 책임(ADR-0005): HTTP 경계·인가·영속 + 가시성은 access.GrantService 위임.
챗 시딩(프롬프트·모델·도구·지식 강제)은 chat(ChatService)이 resolve로 가져가 수행.
"""

from __future__ import annotations

from fastapi import HTTPException
from sqlmodel import Session

from src.domains.access.model import ACCESS_ALL, ALL_RESOURCES, ResourceType
from src.domains.access.schema import GrantInput
from src.domains.access.service import GrantService
from src.domains.assistant.model import Assistant, AssistantItem
from src.domains.assistant.repository import AssistantRepository
from src.domains.assistant.schema import (
    AssistantCreateRequest,
    AssistantItemInput,
    AssistantUpdateRequest,
)
from src.domains.user.model import User

_RESOURCE = str(ResourceType.ASSISTANT)


class AssistantService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = AssistantRepository(session)
        self.grants = GrantService(session)

    # ── admin 저작 ──

    def create(self, admin: User, req: AssistantCreateRequest) -> Assistant:
        a = Assistant(
            category_id=req.category_id,
            name=req.name,
            description=req.description,
            icon=req.icon,
            color=req.color,
            instructions=req.instructions,
            llm_resource_id=req.llm_resource_id,
            rag_group=req.rag_group,
            sort_order=req.sort_order,
            author_id=admin.id,
        )
        return self.repo.create(a)

    def list_assistants(self) -> list[Assistant]:
        return self.repo.list_all()

    def items_of(self, assistant_id: str) -> list[AssistantItem]:
        return self.repo.items_of(assistant_id)

    def get(self, assistant_id: str) -> Assistant:
        a = self.repo.get(assistant_id)
        if a is None:
            raise HTTPException(status_code=404, detail="Assistant not found")
        return a

    def update(self, assistant_id: str, req: AssistantUpdateRequest) -> Assistant:
        a = self.get(assistant_id)
        for key, value in req.model_dump(exclude_unset=True).items():
            setattr(a, key, value)
        return self.repo.save(a)

    def delete(self, assistant_id: str) -> None:
        a = self.get(assistant_id)
        self.repo.replace_items(assistant_id, [])  # item 연쇄 정리
        self.grants.purge(_RESOURCE, assistant_id)  # grant 연쇄 정리
        self.repo.delete(a)

    def set_items(self, assistant_id: str, items: list[AssistantItemInput]) -> list[AssistantItem]:
        self.get(assistant_id)
        rows = [
            AssistantItem(
                assistant_id=assistant_id,
                item_type=it.item_type,
                ref_id=it.ref_id,
                config=it.config,
                sort=it.sort,
            )
            for it in items
        ]
        self.repo.replace_items(assistant_id, rows)
        return self.repo.items_of(assistant_id)

    def publish(self, assistant_id: str) -> Assistant:
        a = self.get(assistant_id)
        a.status = "published"
        return self.repo.save(a)

    def set_grants(self, assistant_id: str, grants: list[GrantInput]) -> None:
        self.get(assistant_id)
        self.grants.set_grants(_RESOURCE, assistant_id, grants)

    def list_grants(self, assistant_id: str):
        self.get(assistant_id)
        return self.grants.list_grants(_RESOURCE, assistant_id)

    # ── 전체접근 정책 (wildcard grant — ADR-0035 §4) ──

    def list_access_policy(self):
        """전체 어시스턴트 접근 wildcard grant 목록(역할/그룹/사용자). SYSADMIN은 암묵이라 미포함."""
        return self.grants.list_grants(_RESOURCE, ALL_RESOURCES)

    def set_access_policy(self, grants: list[GrantInput]) -> None:
        """전체접근 wildcard grant를 통째로 교체 — resource_id='*' (ADR-0035 §2·§4)."""
        self.grants.set_grants(_RESOURCE, ALL_RESOURCES, grants)

    # ── portal 소비 ──

    def catalog(self, user: User) -> list[Assistant]:
        """로그인 사용자에게 보이는 발행 어시스턴트 (ADR-0034/0035).

        전체접근(SYSADMIN·wildcard grant)이면 발행된 전체, 아니면 개별 grant 매칭분만.
        """
        scope = self.grants.access_scope(user, _RESOURCE)
        if scope == ACCESS_ALL:
            return self.repo.list_published_all()
        return self.repo.list_published(scope)

    def assert_accessible(self, assistant_id: str, user: User) -> Assistant:
        """세션 생성 가드 — 발행됨 ∧ grant 매칭이 아니면 404(존재 은폐, IDOR 방지)."""
        a = self.repo.get(assistant_id)
        if a is None or a.status != "published":
            raise HTTPException(status_code=404, detail="Assistant not found")
        if not self.grants.can_access(user, _RESOURCE, assistant_id):
            raise HTTPException(status_code=404, detail="Assistant not found")
        return a

    def resolve(self, assistant_id: str) -> Assistant | None:
        """chat 내부 설정 리졸브용 — 존재하면 반환(접근 검사는 호출부가 세션 생성 시 수행)."""
        return self.repo.get(assistant_id)
