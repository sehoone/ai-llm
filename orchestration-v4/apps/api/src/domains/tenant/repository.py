"""tenant 도메인 영속 계층 (ADR-0037). 플랫폼 전역 — 테넌트 스코프 아님(교차 운영)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, or_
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

    def list_page(
        self,
        *,
        limit: int,
        offset: int,
        q: str | None = None,
        status: str | None = None,
        include_deleted: bool = False,
    ) -> tuple[list[Tenant], int]:
        """서버 페이지네이션 + 이름·주소 검색 + 상태 필터. (rows, total) 반환."""
        conds = []
        if not include_deleted:
            conds.append(Tenant.deleted_at == None)  # noqa: E711
        if status:
            conds.append(Tenant.status == status)
        if q:
            like = f"%{q.lower()}%"
            conds.append(
                or_(
                    func.lower(Tenant.name).like(like),
                    func.lower(func.coalesce(Tenant.path, "")).like(like),
                )
            )
        count_stmt = select(func.count()).select_from(Tenant)
        rows_stmt = select(Tenant).order_by(Tenant.created_at.desc())
        for c in conds:
            count_stmt = count_stmt.where(c)
            rows_stmt = rows_stmt.where(c)
        total = self.session.exec(count_stmt).one()
        rows = self.session.exec(rows_stmt.limit(limit).offset(offset)).all()
        return list(rows), int(total)

    def get(self, tenant_id: str) -> Tenant | None:
        return self.session.get(Tenant, tenant_id)

    def get_by_slug(self, slug: str) -> Tenant | None:
        return self.session.exec(select(Tenant).where(Tenant.slug == slug)).first()

    def get_by_path(self, path: str) -> Tenant | None:
        return self.session.exec(select(Tenant).where(Tenant.path == path)).first()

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
