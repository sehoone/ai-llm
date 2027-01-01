from datetime import datetime
from enum import StrEnum

from pydantic import NaiveDatetime
from sqlmodel import Field, SQLModel


class UserRole(StrEnum):
    # builtin 역할 slug 상수 (ADR-0037 §B — 커스텀 역할은 tenant_role.slug로 표현).
    # PLATFORM_ADMIN=교차 테넌트 운영자, SYSADMIN=테넌트 관리자, MANAGER=중간, USER=일반.
    # 권한 판정 원천은 role_id→tenant_role capability이며, 이 enum은 builtin 식별/표시용.
    PLATFORM_ADMIN = "PLATFORM_ADMIN"
    SYSADMIN = "SYSADMIN"
    MANAGER = "MANAGER"
    USER = "USER"

    @property
    def is_admin(self) -> bool:
        """테넌트 내 관리 권한(소유권 바이패스·관리 UI)을 가진 builtin 역할인가 — 공통 술어.

        역할 정책이 바뀌어도 이 한 곳만 고치면 전 도메인의 admin 체크가 따라온다.
        (세밀 권한은 capability `require_permission`으로 점진 이관 — ADR-0037 §B4.)
        """
        return self in (UserRole.SYSADMIN, UserRole.PLATFORM_ADMIN)

    @property
    def is_platform(self) -> bool:
        """테넌트 경계를 넘는 플랫폼 운영자인가 (ADR-0037 §F)."""
        return self == UserRole.PLATFORM_ADMIN


class User(SQLModel, table=True):
    """로컬 사용자 레코드. 백엔드가 ID/PW를 직접 인증하고 비밀번호를 보관한다.

    - `hashed_password`: bcrypt 해시(자체 인증). API 키 전용 사용자는 None일 수 있다.
    - 정수형 `id`는 orchestrator 테이블들의 user_id FK로 그대로 쓰인다.
    - `idp_subject`: (비활성·보존) OIDC 복귀 시 IdP sub 매핑 키. 자체 인증에서는 null.
    """

    __tablename__ = "users"
    __table_args__ = {"schema": "llmonl"}

    id: int | None = Field(default=None, primary_key=True)
    # 테넌트 소속 (ADR-0037 §A2). NOT NULL 승격 완료 — DB도 NOT NULL(init.sql §D DO 블록).
    # 모든 생성 경로가 테넌트를 스탬프한다(요청=get_current_user, 생성=명시, 워커=컨텍스트 복원).
    # username/email의 전역 UNIQUE는 (tenant_id, …) 스코프로 전환된다(init.sql).
    tenant_id: str = Field(index=True)
    username: str = Field(index=True)
    email: str = Field(index=True)
    hashed_password: str | None = Field(default=None)
    # role: builtin 역할 slug 캐시(표시·is_admin fast-path). 권한 원천은 role_id→tenant_role(§B2).
    role: UserRole = Field(default=UserRole.USER)
    role_id: str | None = Field(default=None, index=True)  # → tenant_role.id (§B2)
    status: str = Field(default="active")
    idp_subject: str | None = Field(default=None, index=True)
    created_at: NaiveDatetime = Field(default_factory=datetime.utcnow)
    updated_at: NaiveDatetime | None = Field(default=None)
