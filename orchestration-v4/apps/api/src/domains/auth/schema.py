from pydantic import BaseModel, Field

from src.domains.user.schema import UserResponse


class LoginRequest(BaseModel):
    # 테넌트 식별 (ADR-0037 §A3) — path(`/t/<path>`) 우선, slug 본문,
    # X-Tenant-* 헤더 순. 미지정 시 기본.
    tenant_path: str | None = Field(default=None, max_length=63)
    tenant_slug: str | None = Field(default=None, max_length=63)
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=128)


class LoginResponse(BaseModel):
    # ADR-0045: 토큰은 httpOnly 쿠키(Set-Cookie)로만 전달 — 바디엔 사용자 정보만(클라가 토큰을 쥐지 않음).
    user: UserResponse


class MeResponse(BaseModel):
    """현재 사용자 + 테넌트·권한 컨텍스트 (ADR-0037 §G2·§I5). 프론트 메뉴·게이트 원천."""

    user: UserResponse
    tenant_id: str | None = None
    tenant_slug: str | None = None
    # `/t/<path>` 진입 주소 (ADR-0037 §A3).
    # 로그아웃·401 재인증 시 테넌트 로그인 화면으로 복귀하기 위해 노출.
    tenant_path: str | None = None
    tenant_name: str | None = None
    role_slug: str | None = None
    capabilities: list[str] = Field(default_factory=list)
    # 교차 범위: "NONE" | "ALL" | 테넌트 id 목록 (§F2)
    platform_scope: str | list[str] = "NONE"


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
