"""인증 라우터 — ID/PW 로그인 + 비밀번호 변경.

백엔드가 자격을 직접 검증하고 HS256 JWT를 발급한다(ADR-0003 전환).
토큰 subject는 로컬 user id이며, role·username·email을 클레임으로 담아 프론트 표시에 쓴다.
"""

from datetime import UTC, datetime

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlmodel import Session

from src.core.config import settings
from src.core.db import get_session
from src.core.response import ApiResponse
from src.core.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)
from src.core.tenant import (
    PLATFORM_SCOPE_ALL,
    PLATFORM_SCOPE_NONE,
    capabilities_var,
    platform_scope_var,
    tenant_id_var,
)
from src.domains.auth.dependencies import get_current_user
from src.domains.auth.repository import RevokedTokenRepository
from src.domains.auth.schema import (
    LoginRequest,
    LoginResponse,
    MeResponse,
    PasswordChangeRequest,
)
from src.domains.auth.service import (
    authenticate,
    resolve_tenant_by_path,
    resolve_tenant_id,
)
from src.domains.tenant.model import Tenant
from src.domains.user.model import User
from src.domains.user.repository import UserRepository
from src.domains.user.schema import UserResponse

router = APIRouter()

# ── 인증 쿠키(httpOnly) — ADR-0045 ──
_AUTH_COOKIE = "access_token"


def _set_auth_cookie(response: Response, token: str) -> None:
    """JWT를 httpOnly 쿠키로 설정. JS 미접근 → XSS 탈취 차단. Secure는 env-gated(운영만)."""
    response.set_cookie(
        key=_AUTH_COOKIE,
        value=token,
        max_age=settings.access_token_expire_minutes * 60,
        httponly=True,
        samesite="lax",
        secure=settings.auth_cookie_secure,
        path="/",
    )


def _clear_auth_cookie(response: Response) -> None:
    response.delete_cookie(
        key=_AUTH_COOKIE, path="/", samesite="lax", secure=settings.auth_cookie_secure
    )


def _bearer_or_cookie_token(request: Request) -> str | None:
    """요청에서 토큰 추출 — Authorization: Bearer(있으면) 또는 access_token 쿠키(브라우저)."""
    auth = request.headers.get("authorization")
    if auth and auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return request.cookies.get(_AUTH_COOKIE)


def _tenant_slug(session: Session, tenant_id: str | None) -> str | None:
    if tenant_id is None:
        return None
    t = session.get(Tenant, tenant_id)
    return t.slug if t else None


def _resolve_tenant(
    session: Session,
    *,
    path: str | None,
    slug: str | None,
    request: Request,
) -> str | None:
    """테넌트 해석 우선순위 (ADR-0037 §A3 개정): path > slug > X-Tenant-Path > X-Tenant-Slug > 기본.

    path가 주어졌는데 해석 실패하면 slug/기본으로 넘어가지 않는다(잘못된 회사로의 조용한 폴백 방지).
    """
    if path:
        return resolve_tenant_by_path(session, path)
    header_path = request.headers.get("x-tenant-path")
    if header_path:
        return resolve_tenant_by_path(session, header_path)
    return resolve_tenant_id(session, slug or request.headers.get("x-tenant-slug"))


def _issue_login(session: Session, user: User, response: Response) -> ApiResponse[LoginResponse]:
    """user → JWT 발급 + httpOnly 쿠키 설정(ADR-0045) + LoginResponse(user만).

    subject=user id, 클레임에 테넌트·역할(서버 게이트·표시용). 토큰은 바디로 내보내지 않는다.
    """
    token = create_access_token(
        subject=str(user.id),
        claims={
            "preferred_username": user.username,
            "email": user.email,
            "roles": [user.role.value],
            "tid": user.tenant_id,
            "tenant_slug": _tenant_slug(session, user.tenant_id),
            "role_slug": user.role.value.lower(),
        },
    )
    _set_auth_cookie(response, token)
    return ApiResponse.ok(LoginResponse(user=UserResponse.model_validate(user)))


# 레이트리밋은 nginx limit_req(zone=login)로 이전
@router.post("/login", response_model=ApiResponse[LoginResponse])
def login(
    req: LoginRequest,
    request: Request,
    response: Response,
    session: Session = Depends(get_session),
) -> ApiResponse[LoginResponse]:
    tenant_id = _resolve_tenant(
        session, path=req.tenant_path, slug=req.tenant_slug, request=request
    )
    if tenant_id is None:
        raise HTTPException(status_code=401, detail="아이디 또는 비밀번호가 올바르지 않습니다.")
    user = authenticate(session, tenant_id, req.username, req.password)
    if user is None:
        raise HTTPException(status_code=401, detail="아이디 또는 비밀번호가 올바르지 않습니다.")
    return _issue_login(session, user, response)


@router.get("/me", response_model=ApiResponse[MeResponse])
def me(
    current: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[MeResponse]:
    """현재 사용자 + 테넌트·권한·교차범위 (ADR-0037 §G2). 프론트 메뉴·게이트 원천.

    get_current_user가 세팅한 contextvar를 그대로 노출 — 역할 특수규칙(SYSADMIN 암묵전권 등)은
    서버가 전개했으므로 프론트는 capabilities[]만 보면 된다.
    """
    scope = platform_scope_var.get()
    if scope == PLATFORM_SCOPE_ALL:
        scope_out: str | list[str] = PLATFORM_SCOPE_ALL
    elif isinstance(scope, frozenset):
        scope_out = sorted(scope)
    else:
        scope_out = PLATFORM_SCOPE_NONE
    target_tid = tenant_id_var.get()
    target_tenant = session.get(Tenant, target_tid) if target_tid else None
    return ApiResponse.ok(
        MeResponse(
            user=UserResponse.model_validate(current),
            tenant_id=target_tid,
            tenant_slug=target_tenant.slug if target_tenant else None,
            tenant_path=target_tenant.path if target_tenant else None,
            tenant_name=target_tenant.name if target_tenant else None,
            role_slug=current.role.value.lower(),
            capabilities=sorted(capabilities_var.get()),
            platform_scope=scope_out,
        )
    )


@router.post("/password", response_model=ApiResponse[None])
def change_password(
    req: PasswordChangeRequest,
    current: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    if not current.hashed_password or not verify_password(
        req.current_password, current.hashed_password
    ):
        raise HTTPException(status_code=400, detail="현재 비밀번호가 올바르지 않습니다.")
    current.hashed_password = hash_password(req.new_password)
    UserRepository(session).save(current)
    return ApiResponse.ok(message="비밀번호가 변경되었습니다.")


@router.post("/logout", response_model=ApiResponse[None])
def logout(
    request: Request,
    response: Response,
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    """현재 JWT를 폐기(블랙리스트) + httpOnly 쿠키 제거 — 만료 전이라도 이후 인증 차단(ADR-0045).

    토큰은 쿠키(브라우저) 또는 Authorization 헤더에서 읽는다. API 키(sk-)는 로그아웃 대상이 아니다.
    토큰이 없거나 무효여도 **쿠키는 지우고** 멱등하게 ok(JS가 httpOnly 쿠키를 못 지우므로 서버가 제거).
    """
    _clear_auth_cookie(response)
    token = _bearer_or_cookie_token(request)
    if not token or token.startswith("sk-"):
        return ApiResponse.ok(message="로그아웃되었습니다.")  # 토큰 없음/‌API키 — 쿠키만 정리, 멱등
    try:
        claims = decode_access_token(token)
    except jwt.PyJWTError:
        return ApiResponse.ok(message="로그아웃되었습니다.")  # 이미 무효 — 멱등
    jti, sub, exp = claims.get("jti"), claims.get("sub"), claims.get("exp")
    if jti and sub and exp:
        expires_at = datetime.fromtimestamp(exp, tz=UTC).replace(tzinfo=None)
        RevokedTokenRepository(session).revoke(jti, int(sub), expires_at)
    return ApiResponse.ok(message="로그아웃되었습니다.")
