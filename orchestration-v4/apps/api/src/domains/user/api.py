from fastapi import APIRouter, Depends, Query
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.auth.dependencies import get_current_user, require_admin, require_superadmin
from src.domains.user.model import User
from src.domains.user.schema import (
    AdminUserUpdateRequest,
    UserCreateRequest,
    UserListResponse,
    UserResponse,
    UserUpdateRequest,
)
from src.domains.user.service import UserService

router = APIRouter()


@router.post("", response_model=ApiResponse[UserResponse], status_code=201)
def create_user(
    req: UserCreateRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[UserResponse]:
    user = UserService(session).create(req)
    return ApiResponse.ok(UserResponse.model_validate(user), message="사용자가 생성되었습니다.")


@router.get("/me", response_model=ApiResponse[UserResponse])
def get_me(current: User = Depends(get_current_user)) -> ApiResponse[UserResponse]:
    return ApiResponse.ok(UserResponse.model_validate(current))


@router.patch("/me", response_model=ApiResponse[UserResponse])
def update_me(
    req: UserUpdateRequest,
    current: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[UserResponse]:
    user = UserService(session).update_me(current.id, req)
    return ApiResponse.ok(UserResponse.model_validate(user))


@router.get("", response_model=ApiResponse[UserListResponse])
def list_users(
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    q: str | None = Query(default=None, max_length=200),
    status: str | None = Query(default=None, pattern="^(active|inactive|invited|suspended)$"),
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[UserListResponse]:
    """관리 테이블용 — 서버 페이지네이션 + 아이디·이메일 검색 + 상태 필터."""
    rows, total = UserService(session).list_page(limit=limit, offset=offset, q=q, status=status)
    return ApiResponse.ok(
        UserListResponse(items=[UserResponse.model_validate(u) for u in rows], total=total)
    )


@router.get("/options", response_model=ApiResponse[list[UserResponse]])
def list_user_options(
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[UserResponse]]:
    """셀렉터·picker용(공유 대상·소유자 등) — 현재 테넌트 사용자 전체. 페이지네이션 없음."""
    users = UserService(session).list_all()
    return ApiResponse.ok([UserResponse.model_validate(u) for u in users])


@router.get("/{user_id}", response_model=ApiResponse[UserResponse])
def get_user(
    user_id: int,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[UserResponse]:
    user = UserService(session).get(user_id)
    return ApiResponse.ok(UserResponse.model_validate(user))


@router.patch("/{user_id}", response_model=ApiResponse[UserResponse])
def admin_update_user(
    user_id: int,
    req: AdminUserUpdateRequest,
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[UserResponse]:
    user = UserService(session).admin_update(user_id, req)
    return ApiResponse.ok(UserResponse.model_validate(user))


@router.delete("/{user_id}", response_model=ApiResponse[None])
def deactivate_user(
    user_id: int,
    _: User = Depends(require_superadmin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    UserService(session).deactivate(user_id)
    return ApiResponse.ok(message="사용자가 비활성화되었습니다.")
