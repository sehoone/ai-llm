"""감사 로그 서비스 (ADR-0037 §J).

권한·역할·grant·교차위임·act-as·테넌트·메뉴 변경을 append-only로 기록한다. 컨텍스트(테넌트·
act-as·request_id)는 contextvar에서 자동 주입 — 호출부는 action·target·diff만 넘긴다.
"""

from __future__ import annotations

from typing import Any

from sqlmodel import Session

from src.core.logging import request_id_var
from src.core.tenant import current_tenant_id_optional, home_tenant_var
from src.domains.access.model import AuditLog


class AuditService:
    def __init__(self, session: Session) -> None:
        self.session = session

    def record(
        self,
        *,
        action: str,
        actor_user_id: int,
        target_type: str | None = None,
        target_id: str | None = None,
        before: dict[str, Any] | None = None,
        after: dict[str, Any] | None = None,
        tenant_id: str | None = None,
    ) -> None:
        current = current_tenant_id_optional()
        home = home_tenant_var.get()
        acting_as = current if (current and home and current != home) else None
        log = AuditLog(
            tenant_id=tenant_id if tenant_id is not None else current,
            actor_user_id=actor_user_id,
            acting_as_tenant=acting_as,
            action=action,
            target_type=target_type,
            target_id=target_id,
            before=before,
            after=after,
            request_id=request_id_var.get(),
        )
        self.session.add(log)
        self.session.commit()
