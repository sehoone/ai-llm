"""access 도메인 라우터 (ADR-0034·0040) — 조직(계층형)·멤버십(공용). 응답은 `ApiResponse[T]`.

grant 저작은 각 소비 리소스 도메인이 자기 라우터에서 GrantService로 위임한다(ADR-0034 §4).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.schema import (
    MemberSetRequest,
    OrganizationCreateRequest,
    OrganizationResponse,
    OrganizationUpdateRequest,
)
from src.domains.access.service import OrganizationService
from src.domains.auth.dependencies import require_admin
from src.domains.user.model import User

router = APIRouter()


@router.post(
    "", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[OrganizationResponse]
)
def create_organization(
    req: OrganizationCreateRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[OrganizationResponse]:
    g = OrganizationService(session).create(req)
    return ApiResponse.ok(OrganizationResponse.from_model(g))


@router.get("", response_model=ApiResponse[list[OrganizationResponse]])
def list_organizations(
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[OrganizationResponse]]:
    rows = OrganizationService(session).list_orgs()
    return ApiResponse.ok(
        [OrganizationResponse.from_model(g, member_count=c) for g, c in rows]
    )


@router.put("/{org_id}", response_model=ApiResponse[OrganizationResponse])
def update_organization(
    org_id: str,
    req: OrganizationUpdateRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[OrganizationResponse]:
    svc = OrganizationService(session)
    g = svc.update(org_id, req)
    return ApiResponse.ok(
        OrganizationResponse.from_model(g, member_count=svc.repo.member_count(g.id))
    )


@router.delete("/{org_id}", response_model=ApiResponse[None])
def delete_organization(
    org_id: str,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    OrganizationService(session).delete(org_id)
    return ApiResponse.ok(None)


@router.get("/{org_id}/members", response_model=ApiResponse[list[int]])
def get_members(
    org_id: str,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[int]]:
    return ApiResponse.ok(OrganizationService(session).members(org_id))


@router.put("/{org_id}/members", response_model=ApiResponse[list[int]])
def set_members(
    org_id: str,
    req: MemberSetRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[int]]:
    return ApiResponse.ok(OrganizationService(session).set_members(org_id, req.user_ids))
