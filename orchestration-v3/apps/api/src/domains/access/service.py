"""access 도메인 서비스 (ADR-0034).

- `GroupService`: 그룹 CRUD·멤버십(관리자).
- `GrantService`: 리소스 횡단 접근 제어 — 소비 도메인(assistant 등)이 재사용하는 공용 API.
  도메인 책임(ADR-0005): 관계형 영속·인가. AI 연산 없음.
"""

from __future__ import annotations

from fastapi import HTTPException
from sqlmodel import Session

from src.domains.access.model import ACCESS_ALL, ALL_RESOURCES, ResourceGrant, UserGroup
from src.domains.access.repository import GrantRepository, GroupRepository, _subject_matches
from src.domains.access.schema import (
    GrantInput,
    UserGroupCreateRequest,
    UserGroupUpdateRequest,
)
from src.domains.user.model import User


class GroupService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = GroupRepository(session)

    def create(self, req: UserGroupCreateRequest) -> UserGroup:
        return self.repo.create(UserGroup(name=req.name, description=req.description))

    def list_groups(self) -> list[tuple[UserGroup, int]]:
        return [(g, self.repo.member_count(g.id)) for g in self.repo.list_all()]

    def get(self, group_id: str) -> UserGroup:
        g = self.repo.get(group_id)
        if g is None:
            raise HTTPException(status_code=404, detail="Group not found")
        return g

    def update(self, group_id: str, req: UserGroupUpdateRequest) -> UserGroup:
        g = self.get(group_id)
        for key, value in req.model_dump(exclude_unset=True).items():
            setattr(g, key, value)
        return self.repo.save(g)

    def delete(self, group_id: str) -> None:
        g = self.get(group_id)
        # 멤버십 정리 + 이 그룹을 가리키는 group grant 정리.
        self.repo.set_members(group_id, [])
        GrantService(self.session).purge_subject("group", group_id)
        self.repo.delete(g)

    def members(self, group_id: str) -> list[int]:
        self.get(group_id)
        return [m.user_id for m in self.repo.members(group_id)]

    def set_members(self, group_id: str, user_ids: list[int]) -> list[int]:
        self.get(group_id)
        self.repo.set_members(group_id, user_ids)
        return self.members(group_id)


class GrantService:
    """리소스 가시성 공용 서비스 — 소비 도메인이 resource_type으로 위임."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = GrantRepository(session)
        self.groups = GroupRepository(session)

    def access_scope(self, user: User, resource_type: str) -> str | set[str]:
        """사용자의 접근 범위 (ADR-0035 §2). 전체면 ACCESS_ALL, 아니면 매칭 resource_id 집합.

        - SYSADMIN은 암묵적 전체접근(저작자 — ADR-0035 §3).
        - (resource_type, '*') wildcard grant가 신원에 매칭되면 전체접근.
        - 그 외는 개별 grant 매칭 id 집합(allow-only, 없으면 빈 집합 = 비노출).
        """
        if user.role.is_admin:
            return ACCESS_ALL
        group_ids = self.groups.group_ids_for_user(user.id)
        groups = set(group_ids)
        for g in self.repo.for_resource(resource_type, ALL_RESOURCES):
            if _subject_matches(g.subject_type, g.subject_id, str(user.role), user.id, groups):
                return ACCESS_ALL
        return self.repo.matching_resource_ids(
            resource_type, user_role=str(user.role), user_id=user.id, group_ids=group_ids
        )

    def visible_ids(self, user: User, resource_type: str) -> set[str]:
        """매칭 resource_id 집합(전체접근이면 호출부가 access_scope로 처리) — 하위호환 헬퍼."""
        scope = self.access_scope(user, resource_type)
        return set() if scope == ACCESS_ALL else scope

    def can_access(self, user: User, resource_type: str, resource_id: str) -> bool:
        """단건 가드 — 상세·세션생성·stream 모든 진입점에서 호출(IDOR 방지).

        전체접근(SYSADMIN·wildcard) 우선, 아니면 개별 grant 매칭.
        """
        scope = self.access_scope(user, resource_type)
        return scope == ACCESS_ALL or resource_id in scope

    def set_grants(
        self, resource_type: str, resource_id: str, grants: list[GrantInput]
    ) -> list[ResourceGrant]:
        """리소스의 grant 목록을 통째로 교체(저작)."""
        rows: list[ResourceGrant] = []
        seen: set[tuple[str, str | None]] = set()
        for g in grants:
            subject_id = None if g.subject_type == "all" else g.subject_id
            if g.subject_type != "all" and not subject_id:
                raise HTTPException(
                    status_code=400, detail=f"{g.subject_type} grant는 subject_id가 필요합니다."
                )
            key = (g.subject_type, subject_id)
            if key in seen:
                continue
            seen.add(key)
            rows.append(
                ResourceGrant(
                    resource_type=resource_type,
                    resource_id=resource_id,
                    subject_type=g.subject_type,
                    subject_id=subject_id,
                )
            )
        self.repo.replace_for_resource(resource_type, resource_id, rows)
        return rows

    def list_grants(self, resource_type: str, resource_id: str) -> list[ResourceGrant]:
        return self.repo.for_resource(resource_type, resource_id)

    def purge(self, resource_type: str, resource_id: str) -> None:
        """리소스 삭제 시 grant 정리 — 소비 도메인이 삭제 트랜잭션에서 호출."""
        self.repo.purge(resource_type, resource_id)

    def purge_subject(self, subject_type: str, subject_id: str) -> None:
        """주체(그룹 등) 삭제 시 그 주체를 가리키는 grant 정리."""
        from sqlmodel import select

        rows = self.session.exec(
            select(ResourceGrant).where(
                ResourceGrant.subject_type == subject_type,
                ResourceGrant.subject_id == subject_id,
            )
        ).all()
        for r in rows:
            self.session.delete(r)
        self.session.commit()
