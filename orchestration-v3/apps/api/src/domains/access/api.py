"""access 도메인 라우터 (ADR-0034) — 그룹·멤버십(공용). 응답은 `ApiResponse[T]`.

grant 저작은 각 소비 리소스 도메인이 자기 라우터에서 GrantService로 위임한다(ADR-0034 §4).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.schema import (
    MemberSetRequest,
    UserGroupCreateRequest,
    UserGroupResponse,
    UserGroupUpdateRequest,
)
from src.domains.access.service import GroupService
from src.domains.auth.dependencies import require_admin
from src.domains.user.model import User

router = APIRouter()


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[UserGroupResponse])
def create_group(
    req: UserGroupCreateRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[UserGroupResponse]:
    g = GroupService(session).create(req)
    return ApiResponse.ok(UserGroupResponse.from_model(g))


@router.get("", response_model=ApiResponse[list[UserGroupResponse]])
def list_groups(
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[UserGroupResponse]]:
    rows = GroupService(session).list_groups()
    return ApiResponse.ok([UserGroupResponse.from_model(g, member_count=c) for g, c in rows])


@router.put("/{group_id}", response_model=ApiResponse[UserGroupResponse])
def update_group(
    group_id: str,
    req: UserGroupUpdateRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[UserGroupResponse]:
    svc = GroupService(session)
    g = svc.update(group_id, req)
    return ApiResponse.ok(UserGroupResponse.from_model(g, member_count=svc.repo.member_count(g.id)))


@router.delete("/{group_id}", response_model=ApiResponse[None])
def delete_group(
    group_id: str,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    GroupService(session).delete(group_id)
    return ApiResponse.ok(None)


@router.get("/{group_id}/members", response_model=ApiResponse[list[int]])
def get_members(
    group_id: str,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[int]]:
    return ApiResponse.ok(GroupService(session).members(group_id))


@router.put("/{group_id}/members", response_model=ApiResponse[list[int]])
def set_members(
    group_id: str,
    req: MemberSetRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[int]]:
    return ApiResponse.ok(GroupService(session).set_members(group_id, req.user_ids))
