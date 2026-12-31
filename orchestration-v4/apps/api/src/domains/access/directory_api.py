"""테넌트 디렉터리 라우터 (ADR-0037 §C3) — 개인 공유 대상 picker.

관리 API(user:manage / require_admin)와 분리된 **읽기 전용 최소** 엔드포인트.
모든 인증 사용자가 자기 테넌트의 사용자·조직을 공유 대상으로 고를 수 있게 한다
(교차 테넌트 불가 — 리포가 current_tenant_id로 스코프).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.schema import DirectoryOrganization, DirectoryUser
from src.domains.access.service import OrganizationService
from src.domains.auth.dependencies import get_current_user
from src.domains.user.model import User
from src.domains.user.repository import UserRepository

router = APIRouter()


@router.get("/users", response_model=ApiResponse[list[DirectoryUser]])
def list_directory_users(
    _: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[DirectoryUser]]:
    rows = UserRepository(session).list_directory()
    return ApiResponse.ok(
        [DirectoryUser(id=u.id, username=u.username, email=u.email) for u in rows]
    )


@router.get("/organizations", response_model=ApiResponse[list[DirectoryOrganization]])
def list_directory_organizations(
    _: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[DirectoryOrganization]]:
    rows = OrganizationService(session).list_orgs()
    return ApiResponse.ok(
        [DirectoryOrganization(id=g.id, name=g.name, member_count=c) for g, c in rows]
    )
