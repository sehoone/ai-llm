"""인증 의존성 — 요청 보호용 FastAPI 의존성.

인증 우선순위:
  1. API 키 (sk- 접두사) — 프로그램 접근
  2. 자체 발급 Bearer 토큰 (ID/PW 로그인 → HS256 JWT, subject = 로컬 user id)
"""

from __future__ import annotations

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlmodel import Session

from src.core.db import get_session
from src.core.security import decode_access_token
from src.domains.api_key.repository import ApiKeyRepository
from src.domains.auth.repository import RevokedTokenRepository
from src.domains.user.model import User
from src.domains.user.repository import UserRepository

_bearer = HTTPBearer()

_INVALID_CREDS = HTTPException(
    status_code=401,
    detail="Invalid authentication credentials",
    headers={"WWW-Authenticate": "Bearer"},
)


# sync 유지 — 동기 Session으로 블로킹 DB를 호출하므로 FastAPI 스레드풀에서 돌려 이벤트 루프를
# 막지 않는다. (로그의 user_id는 async 전환 대신 미들웨어가 JWT sub로 best-effort 주입 — ADR-0031.)
def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
    session: Session = Depends(get_session),
) -> User:
    token = credentials.credentials

    # 1) API 키
    if token.startswith("sk-"):
        api_key = ApiKeyRepository(session).get_by_key(token)
        if api_key is None or not api_key.is_active or api_key.is_expired():
            raise HTTPException(status_code=401, detail="Invalid API Key")
        user = UserRepository(session).get(api_key.user_id)
        if user is None:
            raise HTTPException(status_code=401, detail="User for API key not found")
        return user

    # 2) 자체 발급 JWT → 로컬 user 조회
    try:
        claims = decode_access_token(token)
        user_id = int(claims["sub"])
    except (jwt.PyJWTError, KeyError, ValueError) as e:
        raise _INVALID_CREDS from e

    # 폐기(로그아웃) 토큰 차단 (ADR-0032 Phase 2) — jti가 블랙리스트에 있으면 거부.
    jti = claims.get("jti")
    if jti and RevokedTokenRepository(session).is_revoked(jti):
        raise _INVALID_CREDS

    user = UserRepository(session).get(user_id)
    if user is None or user.status != "active":
        raise _INVALID_CREDS
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if not user.role.is_admin:
        raise HTTPException(status_code=403, detail="Admin privileges required")
    return user


def require_superadmin(user: User = Depends(get_current_user)) -> User:
    if not user.role.is_admin:
        raise HTTPException(status_code=403, detail="Superadmin privileges required")
    return user


def assert_owner_or_admin(owner_id: int, user: User, detail: str = "Access denied") -> None:
    """소유자 또는 관리자만 통과 — 서비스 레이어 소유권 가드 공통 헬퍼 (ADR-0035).

    `if obj.user_id != user.id and not user.role.is_admin: raise 403` 관용구를 한 곳으로 수렴.
    """
    if owner_id != user.id and not user.role.is_admin:
        raise HTTPException(status_code=403, detail=detail)
