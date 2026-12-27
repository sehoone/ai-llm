from sqlmodel import Session, select

from src.core.tenant import current_tenant_id_optional
from src.domains.llm_resource.model import LlmResource


class LlmResourceRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def _scoped(self, stmt):
        """요청 테넌트 컨텍스트가 있으면 tenant_id로 필터(ADR-0037 §A4). 워커·기동(컨텍스트
        없음)은 무필터 — llm_resource는 user_id가 없어 전역 누수 지점이므로 요청 경로만 스코프."""
        tid = current_tenant_id_optional()
        return stmt.where(LlmResource.tenant_id == tid) if tid is not None else stmt

    def get(self, resource_id: int) -> LlmResource | None:
        obj = self.session.get(LlmResource, resource_id)
        tid = current_tenant_id_optional()
        if obj is None or (tid is not None and obj.tenant_id != tid):
            return None
        return obj

    def list_all(self) -> list[LlmResource]:
        return list(
            self.session.exec(
                self._scoped(select(LlmResource)).order_by(LlmResource.priority.desc())
            ).all()
        )

    def list_by_type(self, resource_type: str) -> list[LlmResource]:
        return list(
            self.session.exec(
                self._scoped(select(LlmResource).where(LlmResource.resource_type == resource_type))
                .order_by(LlmResource.priority.desc())
            ).all()
        )

    def list_active_chat_models(self) -> list[LlmResource]:
        return list(
            self.session.exec(
                self._scoped(
                    select(LlmResource).where(
                        LlmResource.resource_type == "chat", LlmResource.is_active == True  # noqa: E712
                    )
                ).order_by(LlmResource.priority.desc())
            ).all()
        )

    def list_active_embedding_models(self) -> list[LlmResource]:
        return list(
            self.session.exec(
                self._scoped(
                    select(LlmResource).where(
                        LlmResource.resource_type == "embedding", LlmResource.is_active == True  # noqa: E712
                    )
                ).order_by(LlmResource.priority.desc())
            ).all()
        )

    def default_chat_model(self) -> LlmResource | None:
        """모델 미선택 시 기본 — 최고 priority 활성 chat 리소스(없으면 None)."""
        rows = self.list_active_chat_models()
        return rows[0] if rows else None

    def default_embedding_model(self) -> LlmResource | None:
        """최고 priority 활성 embedding 리소스(없으면 None) — 메모리 임베더용."""
        rows = self.list_active_embedding_models()
        return rows[0] if rows else None

    def save(self, resource: LlmResource) -> LlmResource:
        self.session.add(resource)
        self.session.commit()
        self.session.refresh(resource)
        return resource

    def delete(self, resource: LlmResource) -> None:
        self.session.delete(resource)
        self.session.commit()
