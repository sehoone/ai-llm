"""assistant 도메인 라우터 (ADR-0033) — 저작·거버넌스(admin) + 카탈로그(portal).

응답은 `ApiResponse[T]`. 저작·발행·삭제·grant는 `require_admin`, 카탈로그는 `get_current_user`.
정적 라우트(/catalog)를 /{id}보다 먼저 선언해 경로 충돌을 피한다(plugin 선례).
세션 생성은 chat 엔드포인트가 `assistant_id`로 수행한다(ADR-0033 §5) — 여기 세션 라우트 없음.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.access.schema import GrantResponse
from src.domains.assistant.schema import (
    AssistantCatalogItem,
    AssistantCreateRequest,
    AssistantGrantsSetRequest,
    AssistantItemInput,
    AssistantItemResponse,
    AssistantResponse,
    AssistantUpdateRequest,
)
from src.domains.assistant.service import AssistantService
from src.domains.auth.dependencies import get_current_user, require_admin
from src.domains.user.model import User

router = APIRouter()


# ── 카탈로그 (portal) ──


@router.get("/catalog", response_model=ApiResponse[list[AssistantCatalogItem]])
def catalog(
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> ApiResponse[list[AssistantCatalogItem]]:
    rows = AssistantService(session).catalog(user)
    return ApiResponse.ok([AssistantCatalogItem.from_model(a) for a in rows])


# ── 전체접근 정책 (admin, wildcard grant — ADR-0035 §4) ──
# 정적 경로라 /{assistant_id}보다 먼저 선언.


@router.get("/access-policy", response_model=ApiResponse[list[GrantResponse]])
def get_access_policy(
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[GrantResponse]]:
    rows = AssistantService(session).list_access_policy()
    return ApiResponse.ok([GrantResponse.from_model(g) for g in rows])


@router.put("/access-policy", response_model=ApiResponse[None])
def set_access_policy(
    req: AssistantGrantsSetRequest,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    AssistantService(session).set_access_policy(req.grants)
    return ApiResponse.ok(None)


# ── 저작 (admin) ──


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[AssistantResponse])
def create_assistant(
    req: AssistantCreateRequest,
    admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[AssistantResponse]:
    a = AssistantService(session).create(admin, req)
    return ApiResponse.ok(AssistantResponse.from_model(a))


@router.get("", response_model=ApiResponse[list[AssistantResponse]])
def list_assistants(
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[AssistantResponse]]:
    svc = AssistantService(session)
    rows = svc.list_assistants()
    return ApiResponse.ok([AssistantResponse.from_model(a, items=svc.items_of(a.id)) for a in rows])


@router.get("/{assistant_id}", response_model=ApiResponse[AssistantResponse])
def get_assistant(
    assistant_id: str,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[AssistantResponse]:
    svc = AssistantService(session)
    a = svc.get(assistant_id)
    return ApiResponse.ok(AssistantResponse.from_model(a, items=svc.items_of(assistant_id)))


@router.put("/{assistant_id}", response_model=ApiResponse[AssistantResponse])
def update_assistant(
    assistant_id: str,
    req: AssistantUpdateRequest,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[AssistantResponse]:
    a = AssistantService(session).update(assistant_id, req)
    return ApiResponse.ok(AssistantResponse.from_model(a))


@router.delete("/{assistant_id}", response_model=ApiResponse[None])
def delete_assistant(
    assistant_id: str,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    AssistantService(session).delete(assistant_id)
    return ApiResponse.ok(None)


@router.put("/{assistant_id}/items", response_model=ApiResponse[list[AssistantItemResponse]])
def set_items(
    assistant_id: str,
    items: list[AssistantItemInput],
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[AssistantItemResponse]]:
    rows = AssistantService(session).set_items(assistant_id, items)
    return ApiResponse.ok([AssistantItemResponse.from_model(it) for it in rows])


@router.get("/{assistant_id}/grants", response_model=ApiResponse[list[GrantResponse]])
def list_grants(
    assistant_id: str,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[list[GrantResponse]]:
    rows = AssistantService(session).list_grants(assistant_id)
    return ApiResponse.ok([GrantResponse.from_model(g) for g in rows])


@router.put("/{assistant_id}/grants", response_model=ApiResponse[None])
def set_grants(
    assistant_id: str,
    req: AssistantGrantsSetRequest,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[None]:
    AssistantService(session).set_grants(assistant_id, req.grants)
    return ApiResponse.ok(None)


@router.post("/{assistant_id}/publish", response_model=ApiResponse[AssistantResponse])
def publish_assistant(
    assistant_id: str,
    _admin: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[AssistantResponse]:
    a = AssistantService(session).publish(assistant_id)
    return ApiResponse.ok(AssistantResponse.from_model(a))
