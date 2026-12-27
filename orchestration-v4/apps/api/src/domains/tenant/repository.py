"""tenant 도메인 영속 계층 (ADR-0037). 플랫폼 전역 — 테넌트 스코프 아님(교차 운영)."""

from __future__ import annotations

from datetime import datetime

from sqlmodel import Session, select

from src.domains.tenant.model import PlatformGrant, Tenant


class TenantRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def list_all(self, *, include_deleted: bool = False) -> list[Tenant]:
        stmt = select(Tenant).order_by(Tenant.created_at.desc())
        if not include_deleted:
            stmt = stmt.where(Tenant.deleted_at == None)  # noqa: E711
        return list(self.session.exec(stmt).all())

    def get(self, tenant_id: str) -> Tenant | None:
        return self.session.get(Tenant, tenant_id)

    def get_by_slug(self, slug: str) -> Tenant | None:
        return self.session.exec(select(Tenant).where(Tenant.slug == slug)).first()

    def save(self, t: Tenant) -> Tenant:
        self.session.add(t)
        self.session.commit()
        self.session.refresh(t)
        return t

    def soft_delete(self, t: Tenant) -> Tenant:
        t.deleted_at = datetime.utcnow()
        t.status = "suspended"
        t.updated_at = datetime.utcnow()
        return self.save(t)


class PlatformGrantRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def for_user(self, user_id: int) -> list[PlatformGrant]:
        return list(
            self.session.exec(
                select(PlatformGrant).where(PlatformGrant.user_id == user_id)
            ).all()
        )

    def replace_for_user(self, user_id: int, grants: list[PlatformGrant]) -> None:
        for existing in self.for_user(user_id):
            self.session.delete(existing)
        for g in grants:
            self.session.add(g)
        self.session.commit()
