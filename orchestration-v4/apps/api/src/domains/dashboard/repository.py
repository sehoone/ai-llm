"""dashboard 집계 쿼리. 읽기 전용 — 여러 도메인 테이블을 가로질러 COUNT/GROUP BY만 수행한다.

교차 도메인 조회지만 AI 연산이 없으므로 engine 위임 없이 repository에서 집계한다(ADR-0005).
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func
from sqlmodel import Session, select

from src.domains.api_key.model import ApiKey
from src.domains.artifact.model import Artifact
from src.domains.chat.model import ChatMessage, ChatSession
from src.domains.llm_resource.model import LlmResource
from src.domains.meeting.model import Meeting
from src.domains.rag.model import Document, RagGroupConfig
from src.domains.user.model import User
from src.domains.workflow.model import WorkflowExecution


class DashboardRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    # ── 단순 카운트 ──
    def count_active_users(self) -> int:
        return self._scalar(
            select(func.count()).select_from(User).where(User.status == "active")
        )

    def count_sessions(self, since: datetime | None = None, until: datetime | None = None) -> int:
        stmt = select(func.count()).select_from(ChatSession)
        stmt = self._apply_range(stmt, ChatSession.created_at, since, until)
        return self._scalar(stmt)

    def count_messages(self, since: datetime | None = None, until: datetime | None = None) -> int:
        stmt = select(func.count()).select_from(ChatMessage)
        stmt = self._apply_range(stmt, ChatMessage.created_at, since, until)
        return self._scalar(stmt)

    def count_users(self, since: datetime | None = None, until: datetime | None = None) -> int:
        stmt = select(func.count()).select_from(User)
        stmt = self._apply_range(stmt, User.created_at, since, until)
        return self._scalar(stmt)

    def count_active_llm_resources(self) -> int:
        return self._scalar(
            select(func.count()).select_from(LlmResource).where(LlmResource.is_active == True)  # noqa: E712
        )

    # ── 상태/라벨 분포 (GROUP BY) ──
    def meetings_by_status(self) -> list[tuple[str, int]]:
        return self._grouped(Meeting.status, Meeting)

    def llm_by_provider(self) -> list[tuple[str, int]]:
        return self._grouped(LlmResource.provider, LlmResource)

    def users_by_role(self) -> list[tuple[str, int]]:
        return self._grouped(User.role, User)

    def messages_by_status(self) -> list[tuple[str, int]]:
        return self._grouped(ChatMessage.status, ChatMessage)

    def top_users_by_sessions(self, limit: int) -> list[tuple[str, int]]:
        """대화 세션 수 상위 사용자 — username 조인(없으면 'user #id' 대체)."""
        c = func.count(ChatSession.id)
        stmt = (
            select(User.username, c)
            .join(ChatSession, ChatSession.user_id == User.id)
            .group_by(User.username)
            .order_by(c.desc())
            .limit(limit)
        )
        return [(str(name), int(cnt)) for name, cnt in self.session.exec(stmt).all()]

    # ── 시계열 (일별) ──
    def sessions_per_day(self, since: datetime) -> list[tuple[str, int]]:
        return self._per_day(ChatSession.created_at, ChatSession, since)

    def messages_per_day(self, since: datetime) -> list[tuple[str, int]]:
        return self._per_day(ChatMessage.created_at, ChatMessage, since)

    def active_users_per_day(self, since: datetime) -> list[tuple[str, int]]:
        """일별 고유 발화 사용자 수 — session 경유로 user_id를 센다."""
        day = func.date(ChatSession.created_at)
        stmt = (
            select(day, func.count(func.distinct(ChatSession.user_id)))
            .where(ChatSession.created_at >= since)
            .group_by(day)
        )
        return [(str(d), int(c)) for d, c in self.session.exec(stmt).all()]

    # ── 콘텐츠 자산 ──
    def count_rag_groups(self) -> int:
        return self._scalar(select(func.count()).select_from(RagGroupConfig))

    def count_documents(self) -> int:
        return self._scalar(select(func.count()).select_from(Document))

    def count_artifacts(self) -> int:
        return self._scalar(select(func.count()).select_from(Artifact))

    def count_api_keys(self, *, active: bool, now: datetime) -> int:
        stmt = select(func.count()).select_from(ApiKey)
        if active:
            stmt = stmt.where(
                ApiKey.is_active == True,  # noqa: E712
                (ApiKey.expires_at.is_(None)) | (ApiKey.expires_at >= now),
            )
        else:
            stmt = stmt.where(
                (ApiKey.is_active == False)  # noqa: E712
                | ((ApiKey.expires_at.is_not(None)) & (ApiKey.expires_at < now))
            )
        return self._scalar(stmt)

    # ── 최근 활동 (도메인별 최신 N건; 서비스가 병합·정렬) ──
    def recent_sessions(self, limit: int) -> list[ChatSession]:
        return list(
            self.session.exec(
                select(ChatSession).order_by(ChatSession.created_at.desc()).limit(limit)
            ).all()
        )

    def recent_meetings(self, limit: int) -> list[Meeting]:
        return list(
            self.session.exec(
                select(Meeting).order_by(Meeting.created_at.desc()).limit(limit)
            ).all()
        )

    def recent_executions(self, limit: int) -> list[WorkflowExecution]:
        return list(
            self.session.exec(
                select(WorkflowExecution).order_by(WorkflowExecution.created_at.desc()).limit(limit)
            ).all()
        )

    # ── 내부 헬퍼 ──
    def _scalar(self, stmt) -> int:
        return int(self.session.exec(stmt).one())

    @staticmethod
    def _apply_range(stmt, column, since: datetime | None, until: datetime | None):
        if since is not None:
            stmt = stmt.where(column >= since)
        if until is not None:
            stmt = stmt.where(column < until)
        return stmt

    def _grouped(self, column, model) -> list[tuple[str, int]]:
        stmt = select(column, func.count()).select_from(model).group_by(column)
        return [(str(v), int(c)) for v, c in self.session.exec(stmt).all()]

    def _per_day(self, column, model, since: datetime) -> list[tuple[str, int]]:
        day = func.date(column)
        stmt = (
            select(day, func.count()).select_from(model).where(column >= since).group_by(day)
        )
        return [(str(d), int(c)) for d, c in self.session.exec(stmt).all()]
