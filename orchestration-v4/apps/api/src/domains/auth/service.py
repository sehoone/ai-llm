"""인증 서비스 — ID/PW 자격 검증 + seed 관리자 보장.

백엔드가 비밀번호를 직접 검증하고 JWT를 발급한다(ADR-0003 전환). 아래 OIDC JIT
프로비저닝(`extract_role`·`provision_user`)은 보존된 비활성 코드 — IdP 복귀 시 재사용.
"""

from __future__ import annotations

import logging

from fastapi import HTTPException
from sqlmodel import Session, select

from src.core.config import settings
from src.core.security import hash_password, verify_password
from src.core.tenant import DEFAULT_TENANT_SLUG, SYSTEM_TENANT_SLUG
from src.domains.access.model import TenantRole
from src.domains.tenant.model import Tenant
from src.domains.user.model import User, UserRole
from src.domains.user.repository import UserRepository

logger = logging.getLogger(__name__)

_VALID_ROLES = {r.value for r in UserRole}


def resolve_tenant_id(session: Session, slug: str | None) -> str | None:
    """slug → 활성 테넌트 id (ADR-0037 §A3). slug 미지정이면 기본 테넌트. 없으면 None."""
    target = slug or DEFAULT_TENANT_SLUG
    tenant = session.exec(select(Tenant).where(Tenant.slug == target)).first()
    if tenant is None or not tenant.is_active:
        return None
    return tenant.id


def resolve_tenant_by_path(session: Session, path: str | None) -> str | None:
    """path(`/t/<path>`) → 활성 테넌트 id (ADR-0037 §A3 개정).

    path 미지정이면 None(상위에서 폴백).
    """
    if not path:
        return None
    tenant = session.exec(select(Tenant).where(Tenant.path == path)).first()
    if tenant is None or not tenant.is_active:
        return None
    return tenant.id


def _builtin_role_id(session: Session, tenant_id: str, slug: str) -> str | None:
    role = session.exec(
        select(TenantRole).where(TenantRole.tenant_id == tenant_id, TenantRole.slug == slug)
    ).first()
    return role.id if role else None


def register(
    session: Session, tenant_id: str, username: str, email: str, password: str
) -> User:
    """사용자 셀프 가입 — role=USER로 생성(테넌트 스코프, ADR-0037 §A3).

    role은 서버가 USER로 고정(권한 상승 방지). 중복은 테넌트 내 기준 409.
    """
    repo = UserRepository(session)
    if repo.get_by_username_in_tenant(tenant_id, username) is not None:
        raise HTTPException(status_code=409, detail="이미 사용 중인 아이디입니다.")
    user = User(
        tenant_id=tenant_id,
        username=username,
        email=email,
        hashed_password=hash_password(password),
        role=UserRole.USER,
        role_id=_builtin_role_id(session, tenant_id, "user"),
    )
    return repo.save(user)


def authenticate(
    session: Session, tenant_id: str, username: str, password: str
) -> User | None:
    """테넌트 스코프 username + 비밀번호 검증 (§A3). 실패 시 None.

    (타이밍 공격 완화를 위해 사용자 부재 시에도 해시 비교를 수행.)
    """
    user = UserRepository(session).get_by_username_in_tenant(tenant_id, username)
    hashed = user.hashed_password if user and user.hashed_password else _DUMMY_HASH
    ok = verify_password(password, hashed)
    if not ok or user is None or not user.hashed_password:
        return None
    if user.status != "active":
        return None
    return user


# 사용자 부재 시 비교용 더미 해시(타이밍 균일화). 모듈 로드 1회 계산.
_DUMMY_HASH = hash_password("x")


def _ensure_seed_user(
    session: Session, *, tenant_slug: str, role: UserRole, role_slug: str,
    username: str, email: str, password: str,
) -> None:
    if not password:
        return
    tenant_id = resolve_tenant_id(session, tenant_slug)
    if tenant_id is None:
        logger.warning("seed 건너뜀 — 테넌트 없음: %s", tenant_slug)
        return
    repo = UserRepository(session)
    if repo.get_by_username_in_tenant(tenant_id, username) is not None:
        return
    user = User(
        tenant_id=tenant_id,
        username=username,
        email=email,
        hashed_password=hash_password(password),
        role=role,
        role_id=_builtin_role_id(session, tenant_id, role_slug),
    )
    repo.save(user)
    logger.info("seed 사용자 생성: %s (tenant=%s, role=%s)", username, tenant_slug, role.value)


def ensure_seed_admin(session: Session) -> None:
    """최초 로그인용 seed SYSADMIN(기본 테넌트)을 보장 (§D). 비밀번호 미설정 시 건너뜀."""
    _ensure_seed_user(
        session,
        tenant_slug=settings.seed_tenant_slug,
        role=UserRole.SYSADMIN,
        role_slug="sysadmin",
        username=settings.seed_admin_username,
        email=settings.seed_admin_email,
        password=settings.seed_admin_password,
    )


def ensure_seed_platform_admin(session: Session) -> None:
    """교차 운영용 seed PLATFORM_ADMIN(시스템 테넌트)을 보장 (§F·§D). 비밀번호 미설정 시 건너뜀."""
    _ensure_seed_user(
        session,
        tenant_slug=SYSTEM_TENANT_SLUG,
        role=UserRole.PLATFORM_ADMIN,
        role_slug="platform_admin",
        username=settings.seed_platform_admin_username,
        email=settings.seed_platform_admin_email,
        password=settings.seed_platform_admin_password,
    )


def extract_role(claims: dict) -> UserRole:
    """토큰의 role 클레임(단일 문자열 또는 배열)에서 우리 역할로 매핑. 미매칭 시 USER."""
    raw = claims.get(settings.oidc_role_claim)
    candidates = raw if isinstance(raw, list) else [raw]
    for c in candidates:
        if isinstance(c, str) and c.upper() in _VALID_ROLES:
            return UserRole(c.upper())
    return UserRole.USER


def provision_user(session: Session, claims: dict) -> User:
    """토큰 클레임으로 로컬 user를 get-or-create하고 role을 동기화."""
    repo = UserRepository(session)
    subject = str(claims["sub"])
    role = extract_role(claims)

    user = repo.get_by_subject(subject)
    if user is None:
        # tenant_id는 NOT NULL(§A2) — OIDC 복귀 시 테넌트 매핑 정교화 전까지 기본 테넌트로 스탬프.
        tenant_id = resolve_tenant_id(session, DEFAULT_TENANT_SLUG)
        if tenant_id is None:
            raise HTTPException(status_code=500, detail="기본 테넌트가 없습니다.")
        user = User(
            tenant_id=tenant_id,
            idp_subject=subject,
            username=str(claims.get(settings.oidc_username_claim) or subject),
            email=str(claims.get(settings.oidc_email_claim) or ""),
            role=role,
        )
        return repo.save(user)

    # role은 IdP가 권위 — 변경 시 동기화
    if user.role != role:
        user.role = role
        repo.save(user)
    return user
