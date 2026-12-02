from datetime import datetime
from enum import StrEnum

from pydantic import NaiveDatetime
from sqlmodel import Field, SQLModel


class UserRole(StrEnum):
    # 역할 3단계 (ADR-0035). SYSADMIN=시스템 관리자(저작·전체접근), MANAGER=중간 관리자,
    # USER=일반 사용자. (구 SUPERADMIN·ADMIN→SYSADMIN, CASHIER→USER 마이그레이션)
    SYSADMIN = "SYSADMIN"
    MANAGER = "MANAGER"
    USER = "USER"

    @property
    def is_admin(self) -> bool:
        """관리 권한(소유권 바이패스·관리 UI)을 가진 역할인가 — 공통 술어 (ADR-0035).

        역할 정책이 바뀌어도 이 한 곳만 고치면 전 도메인의 admin 체크가 따라온다.
        """
        return self == UserRole.SYSADMIN


class User(SQLModel, table=True):
    """로컬 사용자 레코드. 백엔드가 ID/PW를 직접 인증하고 비밀번호를 보관한다.

    - `hashed_password`: bcrypt 해시(자체 인증). API 키 전용 사용자는 None일 수 있다.
    - 정수형 `id`는 orchestrator 테이블들의 user_id FK로 그대로 쓰인다.
    - `idp_subject`: (비활성·보존) OIDC 복귀 시 IdP sub 매핑 키. 자체 인증에서는 null.
    """

    __tablename__ = "users"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    username: str = Field(unique=True)
    email: str = Field(unique=True)
    hashed_password: str | None = Field(default=None)
    role: UserRole = Field(default=UserRole.USER)
    status: str = Field(default="active")
    idp_subject: str | None = Field(default=None, unique=True, index=True)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)
