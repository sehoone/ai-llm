from datetime import datetime

from fastapi import HTTPException
from sqlmodel import Session, select

from src.core.security import hash_password
from src.core.tenant import current_tenant_id
from src.domains.access.model import TenantRole
from src.domains.user.model import User
from src.domains.user.repository import UserRepository
from src.domains.user.schema import (
    AdminUserUpdateRequest,
    UserCreateRequest,
    UserUpdateRequest,
)


class UserService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = UserRepository(session)

    def _role_id(self, tenant_id: str, slug: str) -> str | None:
        role = self.session.exec(
            select(TenantRole).where(TenantRole.tenant_id == tenant_id, TenantRole.slug == slug)
        ).first()
        return role.id if role else None

    def create(self, req: UserCreateRequest) -> User:
        # 관리자 생성 — 현재 테넌트로 스탬프(ADR-0037 §A4·§A2). 중복은 테넌트 내 기준.
        tenant_id = current_tenant_id()
        if self.repo.get_by_username_in_tenant(tenant_id, req.username) is not None:
            raise HTTPException(status_code=409, detail="Username already exists")
        user = User(
            tenant_id=tenant_id,
            username=req.username,
            email=req.email,
            hashed_password=hash_password(req.password),
            role=req.role,
            role_id=self._role_id(tenant_id, req.role.value.lower()),
        )
        return self.repo.save(user)

    def get(self, user_id: int) -> User:
        user = self.repo.get(user_id)
        if user is None:
            raise HTTPException(status_code=404, detail="User not found")
        return user

    def list_page(
        self,
        *,
        limit: int = 20,
        offset: int = 0,
        q: str | None = None,
        status: str | None = None,
    ) -> tuple[list[User], int]:
        return self.repo.list_page(limit=limit, offset=offset, q=q, status=status)

    def list_all(self) -> list[User]:
        """셀렉터·picker용 — 현재 테넌트 사용자 전체(페이지네이션 없음)."""
        return self.repo.list_all_in_tenant()

    def update_me(self, user_id: int, req: UserUpdateRequest) -> User:
        user = self.get(user_id)
        self._apply_profile(user, req.username, req.email)
        return self.repo.save(user)

    def admin_update(self, user_id: int, req: AdminUserUpdateRequest) -> User:
        user = self.get(user_id)
        self._apply_profile(user, req.username, req.email)
        if req.status is not None:
            user.status = req.status
        return self.repo.save(user)

    def deactivate(self, user_id: int) -> None:
        user = self.get(user_id)
        user.status = "inactive"
        user.updated_at = datetime.utcnow()
        self.repo.save(user)

    def _apply_profile(self, user: User, username: str | None, email: str | None) -> None:
        # 중복 검사는 해당 사용자의 테넌트 내 기준 (ADR-0037 §A2 — 테넌트 스코프 UNIQUE).
        tenant_id = user.tenant_id or current_tenant_id()
        if email is not None and email != user.email:
            if self.repo.exists_email_in_tenant(tenant_id, email):
                raise HTTPException(status_code=409, detail="Email already exists")
            user.email = email
        if username is not None and username != user.username:
            if self.repo.exists_username_in_tenant(tenant_id, username):
                raise HTTPException(status_code=409, detail="Username already exists")
            user.username = username
        user.updated_at = datetime.utcnow()
