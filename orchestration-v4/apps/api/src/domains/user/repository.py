from sqlalchemy import func, or_
from sqlmodel import Session, select

from src.core.tenant import current_tenant_id
from src.domains.user.model import User


class UserRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def get(self, user_id: int) -> User | None:
        return self.session.get(User, user_id)

    def get_by_subject(self, idp_subject: str) -> User | None:
        return self.session.exec(
            select(User).where(User.idp_subject == idp_subject)
        ).first()

    def get_by_username(self, username: str) -> User | None:
        return self.session.exec(select(User).where(User.username == username)).first()

    def get_by_username_in_tenant(self, tenant_id: str, username: str) -> User | None:
        """테넌트 스코프 username 조회 — 로그인·seed용(컨텍스트 미설정 시점)."""
        return self.session.exec(
            select(User).where(User.tenant_id == tenant_id, User.username == username)
        ).first()

    def list_page(
        self,
        *,
        limit: int,
        offset: int,
        q: str | None = None,
        status: str | None = None,
    ) -> tuple[list[User], int]:
        """서버 페이지네이션 + 아이디·이메일 검색 + 상태 필터. (rows, total) 반환.

        현재 테넌트로 스코프 (ADR-0037 §A4) — 관리자는 자기 테넌트 사용자만 본다.
        """
        conds = [User.tenant_id == current_tenant_id()]
        if status:
            conds.append(User.status == status)
        if q:
            like = f"%{q.lower()}%"
            conds.append(
                or_(func.lower(User.username).like(like), func.lower(User.email).like(like))
            )
        count_stmt = select(func.count()).select_from(User)
        rows_stmt = select(User).order_by(User.created_at.desc(), User.id.desc())
        for c in conds:
            count_stmt = count_stmt.where(c)
            rows_stmt = rows_stmt.where(c)
        total = self.session.exec(count_stmt).one()
        rows = self.session.exec(rows_stmt.limit(limit).offset(offset)).all()
        return list(rows), int(total)

    def list_all_in_tenant(self) -> list[User]:
        """현재 테넌트의 사용자 전체(셀렉터·picker용, 상태 무관) — ADR-0037 §A4."""
        return list(
            self.session.exec(
                select(User).where(User.tenant_id == current_tenant_id()).order_by(User.username)
            ).all()
        )

    def list_directory(self) -> list[User]:
        """현재 테넌트의 활성 사용자 전체(공유 picker용, 최소 필드) — ADR-0037 §C3."""
        return list(
            self.session.exec(
                select(User)
                .where(User.tenant_id == current_tenant_id(), User.status == "active")
                .order_by(User.username)
            ).all()
        )

    def exists_username_in_tenant(self, tenant_id: str, username: str) -> bool:
        return (
            self.session.exec(
                select(User.id).where(User.tenant_id == tenant_id, User.username == username)
            ).first()
            is not None
        )

    def exists_email_in_tenant(self, tenant_id: str, email: str) -> bool:
        return (
            self.session.exec(
                select(User.id).where(User.tenant_id == tenant_id, User.email == email)
            ).first()
            is not None
        )

    def save(self, user: User) -> User:
        self.session.add(user)
        self.session.commit()
        self.session.refresh(user)
        return user
