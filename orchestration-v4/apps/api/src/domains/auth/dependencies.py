"""인증 의존성 — 요청 보호용 FastAPI 의존성.

인증 우선순위:
  1. API 키 (sk- 접두사) — 프로그램 접근
  2. 자체 발급 Bearer 토큰 (ID/PW 로그인 → HS256 JWT, subject = 로컬 user id)
"""

from __future__ import annotations

import logging

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlmodel import Session, select

from src.core.db import get_session
from src.core.security import decode_access_token
from src.core.tenant import (
    PLATFORM_SCOPE_ALL,
    PLATFORM_SCOPE_NONE,
    has_capability,
    set_request_context,
)
from src.domains.access.permissions import PermissionService
from src.domains.api_key.repository import ApiKeyRepository
from src.domains.auth.repository import RevokedTokenRepository
from src.domains.tenant.model import Tenant
from src.domains.user.model import User
from src.domains.user.repository import UserRepository

logger = logging.getLogger(__name__)

# auto_error=False: Authorization 헤더가 없어도 통과시키고, 쿠키(access_token)로 폴백한다(ADR-0045).
_bearer = HTTPBearer(auto_error=False)

_AUTH_COOKIE = "access_token"


def _establish_context(session: Session, user: User, request: Request | None) -> None:
    """사용자의 테넌트·권한·교차범위를 1회 해석해 요청 컨텍스트(core/tenant)에 주입 (§A4·§F2).

    일반 사용자는 소속 테넌트로 스코프. 교차 주체(§F)가 `X-Act-As-Tenant`를 보내면 범위를
    검증하고 그 대상 테넌트로 전환(capability도 대상 기준). 범위 밖이면 403.
    """
    psvc = PermissionService(session)
    home = user.tenant_id
    scope = psvc.platform_scope(user)
    target = home
    caps = psvc.effective_capabilities(user)

    act_as = request.headers.get("x-act-as-tenant") if request is not None else None
    if act_as and scope != PLATFORM_SCOPE_NONE:
        allowed = scope == PLATFORM_SCOPE_ALL or (isinstance(scope, frozenset) and act_as in scope)
        if not allowed:
            raise HTTPException(status_code=403, detail="해당 테넌트에 대한 교차 권한이 없습니다.")
        tenant = session.exec(select(Tenant).where(Tenant.id == act_as)).first()
        if tenant is None or not tenant.is_active:
            # stale/무효 act-as 선택(예: 대상 테넌트 삭제·재시드) — 하드 404로 세션을 brick하지 않고
            # **홈 테넌트로 폴백**한다. /me 등 모든 요청이 막혀 재로그인조차 불가해지는 것을 방지
            # (클라이언트는 X-Act-As-Tenant를 정리해 해소). 범위 밖(403)과는 구분 — 여긴 부재/비활성만.
            logger.warning(
                "act_as_target_unresolved_fallback_home",
                extra={"act_as": act_as, "user_id": user.id, "home_tenant_id": home},
            )
        else:
            target = act_as
            caps = psvc.platform_capabilities_for(user, act_as)

    set_request_context(
        tenant_id=target, home_tenant_id=home, platform_scope=scope, capabilities=caps
    )

_INVALID_CREDS = HTTPException(
    status_code=401,
    detail="Invalid authentication credentials",
    headers={"WWW-Authenticate": "Bearer"},
)


# 사용자 자격 해석(sync) — 동기 Session으로 블로킹 DB 호출. 컨텍스트 세팅은 async 래퍼가 수행.
def _resolve_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: Session = Depends(get_session),
) -> User:
    # 토큰 원천 이원화(ADR-0045): Authorization 헤더(API 키·프로그래매틱) 우선, 없으면 httpOnly 쿠키(브라우저).
    token = credentials.credentials if credentials else request.cookies.get(_AUTH_COOKIE)
    if not token:
        raise _INVALID_CREDS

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

    # 폐기(로그아웃) 토큰 차단 — jti가 블랙리스트에 있으면 거부.
    jti = claims.get("jti")
    if jti and RevokedTokenRepository(session).is_revoked(jti):
        raise _INVALID_CREDS

    user = UserRepository(session).get(user_id)
    if user is None or user.status != "active":
        raise _INVALID_CREDS
    return user


async def get_current_user(
    request: Request,
    user: User = Depends(_resolve_user),
    session: Session = Depends(get_session),
) -> User:
    """인증된 사용자 + 테넌트·권한 컨텍스트 주입 (§A4·§F2).

    **async 래퍼가 핵심**: 컨텍스트를 요청 태스크 프레임에서 세팅해야 contextvar가 sync
    엔드포인트(스레드풀 실행)와 그 안의 쓰기 스탬프(before_flush)·읽기 스코프(_scoped)·
    require_permission까지 전파된다. sync 의존성에서 세팅하면 스레드풀 복사본에 갇혀 안 보인다.
    """
    _establish_context(session, user, request)
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if not user.role.is_admin:
        raise HTTPException(status_code=403, detail="Admin privileges required")
    return user


def require_permission(capability: str):
    """capability 게이트 의존성 팩토리 (ADR-0037 §B4).

    작업 대상 테넌트에서 해당 capability(역할 또는 교차 위임) 보유 시 통과. SYSADMIN 암묵
    전체권·교차 범위는 get_current_user가 contextvar에 전개해 두므로 여기선 보유 여부만 본다.
    `require_admin`에서 세밀 권한으로 점진 이관할 때 이 팩토리를 쓴다.
    """

    def _dep(user: User = Depends(get_current_user)) -> User:
        if not has_capability(capability):
            raise HTTPException(status_code=403, detail=f"'{capability}' 권한이 필요합니다.")
        return user

    return _dep


def assert_owner_or_admin(owner_id: int, user: User, detail: str = "Access denied") -> None:
    """소유자 또는 관리자만 통과 — 서비스 레이어 소유권 가드 공통 헬퍼.

    `if obj.user_id != user.id and not user.role.is_admin: raise 403` 관용구를 한 곳으로 수렴.
    """
    if owner_id != user.id and not user.role.is_admin:
        raise HTTPException(status_code=403, detail=detail)
