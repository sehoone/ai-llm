"""개인 리소스 공유 공통 헬퍼 (ADR-0037 §C).

소유자 자동 접근 + resource_grant(view/edit) 공유를 리소스 종류와 무관하게 한 곳에서 처리한다.
소비 도메인(project·meeting·chat·workflow·skill·rag)은 `(repo.get, user_id)`만 제공하고
이 헬퍼에 위임 — 20줄 공유 로직을 도메인마다 재구현하지 않는다(ADR-0034 grant 재사용 원칙).

- 접근 판정은 `GrantService`(중앙 IDOR 가드·레벨). 소유자·SYSADMIN은 full.
- 공유 설정 변경(set_shares)은 소유자 또는 SYSADMIN만(§C 결정) — 감사 로그(grant.set) 기록.
- 교차 테넌트 공유 없음 — grant·subject 매칭이 테넌트 스코프라 자연 차단.
"""

from __future__ import annotations

from fastapi import HTTPException
from sqlmodel import Session

from src.domains.access.audit import AuditService
from src.domains.access.model import AccessLevel, ResourceGrant, ResourceType
from src.domains.access.schema import GrantInput
from src.domains.access.service import GrantService
from src.domains.user.model import User


class PersonalSharing:
    """리소스 종류 1개에 묶이는 개인 공유 파사드. 도메인 서비스가 인스턴스로 보유·위임."""

    def __init__(self, session: Session, resource_type: ResourceType) -> None:
        self.session = session
        self.rt = str(resource_type)
        self.grants = GrantService(session)

    # ── 접근 판정 (소유자 ∪ SYSADMIN ∪ grant) ──
    def can_read(self, user: User, resource_id: str, owner_id: int) -> bool:
        return owner_id == user.id or self.grants.can_access(user, self.rt, resource_id)

    def can_edit(self, user: User, resource_id: str, owner_id: int) -> bool:
        return owner_id == user.id or self.grants.can_access(
            user, self.rt, resource_id, require=AccessLevel.EDIT
        )

    def assert_read(self, user: User, resource_id: str, owner_id: int) -> None:
        if not self.can_read(user, resource_id, owner_id):
            raise HTTPException(status_code=403, detail="공유받지 않은 리소스입니다.")

    def assert_edit(self, user: User, resource_id: str, owner_id: int) -> None:
        if not self.can_edit(user, resource_id, owner_id):
            raise HTTPException(status_code=403, detail="편집 권한이 없습니다.")

    # ── 'Shared with me' 목록 — grant로 보이는 id(소유분은 호출부가 제외) ──
    def shared_in_ids(self, user: User) -> set[str]:
        return self.grants.visible_ids(user, self.rt)

    # ── 공유 저작 (소유자 전용 가드는 도메인 get_owned가 수행) ──
    def list_shares(self, resource_id: str) -> list[ResourceGrant]:
        return self.grants.list_grants(self.rt, resource_id)

    def set_shares(
        self, actor: User, resource_id: str, grants: list[GrantInput]
    ) -> list[ResourceGrant]:
        """grant 목록을 통째로 교체하고 감사 로그(grant.set)를 남긴다(§J)."""
        before = [self._audit_row(g) for g in self.grants.list_grants(self.rt, resource_id)]
        rows = self.grants.set_grants(self.rt, resource_id, grants)
        AuditService(self.session).record(
            action="grant.set",
            actor_user_id=actor.id,
            target_type="resource_grant",
            target_id=f"{self.rt}:{resource_id}",
            before={"grants": before},
            after={"grants": [self._audit_row(g) for g in rows]},
        )
        return rows

    def purge(self, resource_id: str) -> None:
        """리소스 삭제 시 공유 grant 정리 — 소비 도메인의 delete 트랜잭션에서 호출."""
        self.grants.purge(self.rt, resource_id)

    @staticmethod
    def _audit_row(g: ResourceGrant) -> dict[str, str | None]:
        return {"subject_type": g.subject_type, "subject_id": g.subject_id, "level": g.access_level}
