"""assistant 도메인 영속 계층 (ADR-0033). assistant·item CRUD (llmonl). FK 없이 연쇄 정리."""

from __future__ import annotations

from sqlmodel import Session, select

from src.core.tenant import current_tenant_id_optional
from src.domains.assistant.model import Assistant, AssistantItem


class AssistantRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def _scoped(self, stmt):
        """요청 테넌트 컨텍스트가 있으면 tenant_id로 필터(ADR-0037 §A5) — 카탈로그 교차 노출 차단.

        어시스턴트는 user_id 소유가 아니라 발행·grant 모델이라, SYSADMIN 전체접근(access_scope=ALL)이
        테넌트를 넘지 않도록 테이블 자체도 테넌트로 스코프한다.
        """
        tid = current_tenant_id_optional()
        return stmt.where(Assistant.tenant_id == tid) if tid is not None else stmt

    def create(self, a: Assistant) -> Assistant:
        self.session.add(a)
        self.session.commit()
        self.session.refresh(a)
        return a

    def get(self, assistant_id: str) -> Assistant | None:
        a = self.session.get(Assistant, assistant_id)
        tid = current_tenant_id_optional()
        if a is None or (tid is not None and a.tenant_id != tid):
            return None
        return a

    def list_all(self) -> list[Assistant]:
        return list(
            self.session.exec(
                self._scoped(select(Assistant)).order_by(
                    Assistant.sort_order, Assistant.created_at.desc()
                )
            ).all()
        )

    def list_published(self, ids: set[str]) -> list[Assistant]:
        """발행됨 + id 필터(가시성) 교집합 — 포털 카탈로그용. ids가 비면 빈 목록."""
        if not ids:
            return []
        return list(
            self.session.exec(
                self._scoped(
                    select(Assistant).where(
                        Assistant.status == "published", Assistant.id.in_(ids)
                    )
                ).order_by(Assistant.sort_order, Assistant.created_at.desc())
            ).all()
        )

    def list_published_all(self) -> list[Assistant]:
        """발행된 전체 — 전체접근(SYSADMIN·wildcard) 사용자 카탈로그용(테넌트 스코프)."""
        return list(
            self.session.exec(
                self._scoped(select(Assistant).where(Assistant.status == "published")).order_by(
                    Assistant.sort_order, Assistant.created_at.desc()
                )
            ).all()
        )

    def save(self, a: Assistant) -> Assistant:
        self.session.add(a)
        self.session.commit()
        self.session.refresh(a)
        return a

    def delete(self, a: Assistant) -> None:
        self.session.delete(a)
        self.session.commit()

    # ── items ──

    def items_of(self, assistant_id: str) -> list[AssistantItem]:
        return list(
            self.session.exec(
                select(AssistantItem)
                .where(AssistantItem.assistant_id == assistant_id)
                .order_by(AssistantItem.sort)
            ).all()
        )

    def replace_items(self, assistant_id: str, items: list[AssistantItem]) -> None:
        for existing in self.items_of(assistant_id):
            self.session.delete(existing)
        for it in items:
            self.session.add(it)
        self.session.commit()
