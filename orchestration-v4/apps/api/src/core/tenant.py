"""테넌트·권한 요청 컨텍스트 (ADR-0037 §A4·§B4·§F).

ADR-0031의 request_id contextvar와 동형. `get_current_user`가 사용자를 로드한 직후
이 컨텍스트를 세팅하고, 쓰기 스탬프(`core/db.py` before_flush 이벤트)·읽기 스코프(도메인
리포의 `_scoped` 필터)·`require_permission`이 읽는다. engine은 테넌트를 모른다(ADR-0005)
— core 횡단 인프라로만 둔다.

- `tenant_id_var`: 현재 요청의 **작업 대상** 테넌트. 일반 사용자는 소속 테넌트,
  교차 주체(§F)는 act-as 대상 테넌트. 데이터 스코프의 기준.
- `home_tenant_var`: 사용자의 실제 소속(`users.tenant_id`).
- `platform_scope_var`: 교차 테넌트 범위 — `NONE` | `ALL` | `frozenset[tenant_id]`.
- `capabilities_var`: 작업 대상 테넌트에서의 유효 capability 집합.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

# 예약 슬러그 (§A1). 시스템 테넌트는 PLATFORM_ADMIN 소속처, default는 기본 테넌트.
SYSTEM_TENANT_SLUG = "platform"
DEFAULT_TENANT_SLUG = "default"

# 교차 테넌트 범위 센티넬 (§F2).
PLATFORM_SCOPE_NONE = "NONE"
PLATFORM_SCOPE_ALL = "ALL"

tenant_id_var: ContextVar[str | None] = ContextVar("tenant_id", default=None)
home_tenant_var: ContextVar[str | None] = ContextVar("home_tenant_id", default=None)
# "NONE" | "ALL" | frozenset[str]
platform_scope_var: ContextVar[object] = ContextVar("platform_scope", default=PLATFORM_SCOPE_NONE)
capabilities_var: ContextVar[frozenset[str]] = ContextVar("capabilities", default=frozenset())


def current_tenant_id() -> str:
    """현재 작업 대상 테넌트. 미설정이면 예외(fail-closed) — 스코프 누락을 사고로 삼지 않는다."""
    tid = tenant_id_var.get()
    if tid is None:
        raise RuntimeError("tenant_context_not_set")
    return tid


def current_tenant_id_optional() -> str | None:
    return tenant_id_var.get()


def home_tenant_id() -> str | None:
    return home_tenant_var.get()


def has_capability(capability: str) -> bool:
    """작업 대상 테넌트에서 해당 capability 보유 여부 (§B4). require_permission이 사용."""
    return capability in capabilities_var.get()


def is_platform_principal() -> bool:
    """교차 테넌트 주체인가 (§F) — platform_scope가 NONE이 아니면 참."""
    return platform_scope_var.get() != PLATFORM_SCOPE_NONE


def can_act_as(tenant_id: str) -> bool:
    """이 주체가 대상 테넌트로 act-as 할 수 있는가 (§F2)."""
    scope = platform_scope_var.get()
    if scope == PLATFORM_SCOPE_ALL:
        return True
    if isinstance(scope, frozenset):
        return tenant_id in scope
    return False


def set_request_context(
    *,
    tenant_id: str | None,
    home_tenant_id: str | None,
    platform_scope: object = PLATFORM_SCOPE_NONE,
    capabilities: frozenset[str] | set[str] = frozenset(),
) -> None:
    """요청 1건의 테넌트·권한 컨텍스트를 세팅 (get_current_user가 user 로드 직후 호출)."""
    tenant_id_var.set(tenant_id)
    home_tenant_var.set(home_tenant_id)
    platform_scope_var.set(platform_scope)
    capabilities_var.set(frozenset(capabilities))


@contextmanager
def ensure_tenant_context(tenant_id: str | None) -> Iterator[None]:
    """요청 밖(워커·스케줄러·웹훅) 삽입 경로가 테넌트 컨텍스트를 복원 (ADR-0037 §A4·§Consequences).

    이미 컨텍스트가 있으면(요청 경로) 그대로 둔다. 없고 tenant_id가 주어지면 그 테넌트로
    세팅해 before_flush 쓰기 스탬프가 동작하게 한다(tenant_id NOT NULL 보장). 도메인 행
    (meeting·workflow 등)의 `tenant_id`에서 복원한다.
    """
    if current_tenant_id_optional() is not None or not tenant_id:
        yield
        return
    tok_t = tenant_id_var.set(tenant_id)
    tok_h = home_tenant_var.set(tenant_id)
    try:
        yield
    finally:
        tenant_id_var.reset(tok_t)
        home_tenant_var.reset(tok_h)


def reset_request_context() -> None:
    tenant_id_var.set(None)
    home_tenant_var.set(None)
    platform_scope_var.set(PLATFORM_SCOPE_NONE)
    capabilities_var.set(frozenset())
