"""access 도메인 영속 계층 (ADR-0034). group·멤버십·grant CRUD (llmonl)."""

from __future__ import annotations

from sqlmodel import Session, select

from src.domains.access.model import ResourceGrant, UserGroup, UserGroupMember


class GroupRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def create(self, g: UserGroup) -> UserGroup:
        self.session.add(g)
        self.session.commit()
        self.session.refresh(g)
        return g

    def get(self, group_id: str) -> UserGroup | None:
        return self.session.get(UserGroup, group_id)

    def list_all(self) -> list[UserGroup]:
        return list(
            self.session.exec(select(UserGroup).order_by(UserGroup.created_at.desc())).all()
        )

    def save(self, g: UserGroup) -> UserGroup:
        self.session.add(g)
        self.session.commit()
        self.session.refresh(g)
        return g

    def delete(self, g: UserGroup) -> None:
        self.session.delete(g)
        self.session.commit()

    # ── membership ──

    def members(self, group_id: str) -> list[UserGroupMember]:
        return list(
            self.session.exec(
                select(UserGroupMember).where(UserGroupMember.group_id == group_id)
            ).all()
        )

    def member_count(self, group_id: str) -> int:
        return len(self.members(group_id))

    def group_ids_for_user(self, user_id: int) -> list[str]:
        return list(
            self.session.exec(
                select(UserGroupMember.group_id).where(UserGroupMember.user_id == user_id)
            ).all()
        )

    def set_members(self, group_id: str, user_ids: list[int]) -> None:
        """그룹 멤버를 user_ids로 교체(기존 전부 제거 후 삽입)."""
        for m in self.members(group_id):
            self.session.delete(m)
        for uid in dict.fromkeys(user_ids):  # 중복 제거, 순서 유지
            self.session.add(UserGroupMember(group_id=group_id, user_id=uid))
        self.session.commit()


class GrantRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def for_resource(self, resource_type: str, resource_id: str) -> list[ResourceGrant]:
        return list(
            self.session.exec(
                select(ResourceGrant).where(
                    ResourceGrant.resource_type == resource_type,
                    ResourceGrant.resource_id == resource_id,
                )
            ).all()
        )

    def matching_resource_ids(
        self,
        resource_type: str,
        *,
        user_role: str,
        user_id: int,
        group_ids: list[str],
    ) -> set[str]:
        """주체 신원에 매칭되는 grant가 있는 resource_id 집합 (목록 필터용)."""
        rows = self.session.exec(
            select(
                ResourceGrant.resource_id, ResourceGrant.subject_type, ResourceGrant.subject_id
            ).where(ResourceGrant.resource_type == resource_type)
        ).all()
        groups = set(group_ids)
        out: set[str] = set()
        for resource_id, subject_type, subject_id in rows:
            if resource_id == "*":
                continue  # wildcard(전체접근)은 access_scope가 처리 — 개별 id 집합에 넣지 않음
            if _subject_matches(subject_type, subject_id, user_role, user_id, groups):
                out.add(resource_id)
        return out

    def replace_for_resource(
        self, resource_type: str, resource_id: str, grants: list[ResourceGrant]
    ) -> None:
        for existing in self.for_resource(resource_type, resource_id):
            self.session.delete(existing)
        for g in grants:
            self.session.add(g)
        self.session.commit()

    def purge(self, resource_type: str, resource_id: str) -> None:
        for existing in self.for_resource(resource_type, resource_id):
            self.session.delete(existing)
        self.session.commit()


def _subject_matches(
    subject_type: str,
    subject_id: str | None,
    user_role: str,
    user_id: int,
    group_ids: set[str],
) -> bool:
    if subject_type == "all":
        return True
    if subject_type == "role":
        return subject_id == user_role
    if subject_type == "user":
        return subject_id == str(user_id)
    if subject_type == "group":
        return subject_id in group_ids
    return False
