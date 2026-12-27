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

    def list(self, limit: int = 20, offset: int = 0) -> list[User]:
        # 현재 테넌트로 스코프 (ADR-0037 §A4) — 관리자는 자기 테넌트 사용자만 본다.
        return list(
            self.session.exec(
                select(User)
                .where(User.tenant_id == current_tenant_id())
                .order_by(User.id)
                .offset(offset)
                .limit(limit)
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
