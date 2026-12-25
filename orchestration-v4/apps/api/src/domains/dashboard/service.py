"""dashboard 집계 조립. repository 결과를 단일 DashboardSummary로 합성한다."""

from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlmodel import Session

from src.domains.dashboard.repository import DashboardRepository
from src.domains.dashboard.schema import (
    ActivityItem,
    ContentCounts,
    CountSlice,
    DashboardSummary,
    KpiCard,
    StatusCount,
    TrendPoint,
)

RECENT_LIMIT = 8
TOP_USERS_LIMIT = 5


class DashboardService:
    def __init__(self, session: Session) -> None:
        self.repo = DashboardRepository(session)

    def summary(self, days: int) -> DashboardSummary:
        days = max(1, min(days, 365))
        now = datetime.utcnow()
        range_start = now - timedelta(days=days)
        today_start = datetime.combine(now.date(), datetime.min.time())
        week_start = now - timedelta(days=7)
        prev_week_start = now - timedelta(days=14)

        return DashboardSummary(
            range_days=days,
            kpis=self._kpis(week_start, prev_week_start, today_start),
            usage_trend=self._trend(range_start, days),
            recent=self._recent(),
            providers=[CountSlice(label=p, count=c) for p, c in self.repo.llm_by_provider()],
            meetings=self._status(self.repo.meetings_by_status()),
            user_roles=[CountSlice(label=r, count=c) for r, c in self.repo.users_by_role()],
            top_users=[
                CountSlice(label=u, count=c)
                for u, c in self.repo.top_users_by_sessions(TOP_USERS_LIMIT)
            ],
            message_status=self._status(self.repo.messages_by_status()),
            content=self._content(now),
        )

    # ── KPI 카드 ──
    def _kpis(
        self,
        week_start: datetime,
        prev_week_start: datetime,
        today_start: datetime,
    ) -> list[KpiCard]:
        new_users = self.repo.count_users(since=week_start)
        prev_users = self.repo.count_users(since=prev_week_start, until=week_start)

        sessions_week = self.repo.count_sessions(since=week_start)
        sessions_prev = self.repo.count_sessions(since=prev_week_start, until=week_start)

        msgs_today = self.repo.count_messages(since=today_start)
        msgs_yesterday = self.repo.count_messages(
            since=today_start - timedelta(days=1), until=today_start
        )

        providers = len(self.repo.llm_by_provider())

        return [
            KpiCard(
                key="active_users",
                label="활성 사용자",
                value=self.repo.count_active_users(),
                delta=new_users - prev_users,
                sublabel=f"최근 7일 신규 {new_users}명",
            ),
            KpiCard(
                key="total_sessions",
                label="총 대화 수",
                value=self.repo.count_sessions(),
                delta=sessions_week - sessions_prev,
                sublabel="최근 7일 대비",
            ),
            KpiCard(
                key="messages_today",
                label="오늘 메시지",
                value=msgs_today,
                delta=msgs_today - msgs_yesterday,
                sublabel="전일 대비",
            ),
            KpiCard(
                key="active_llm_resources",
                label="활성 LLM 리소스",
                value=self.repo.count_active_llm_resources(),
                sublabel=f"provider {providers}종",
            ),
        ]

    # ── 시계열 (빈 날짜 0으로 채움) ──
    def _trend(self, since: datetime, days: int) -> list[TrendPoint]:
        sessions = dict(self.repo.sessions_per_day(since))
        messages = dict(self.repo.messages_per_day(since))
        users = dict(self.repo.active_users_per_day(since))

        start_day = since.date()
        points: list[TrendPoint] = []
        for i in range(days + 1):
            d = start_day + timedelta(days=i)
            if d > date.today():
                break
            key = d.isoformat()
            points.append(
                TrendPoint(
                    date=key,
                    sessions=sessions.get(key, 0),
                    messages=messages.get(key, 0),
                    active_users=users.get(key, 0),
                )
            )
        return points

    # ── 최근 활동 (도메인 병합 → 최신순 상위 N) ──
    def _recent(self) -> list[ActivityItem]:
        items: list[ActivityItem] = []
        for s in self.repo.recent_sessions(RECENT_LIMIT):
            items.append(
                ActivityItem(
                    type="chat",
                    title=s.title or "New chat",
                    user_id=s.user_id,
                    created_at=s.created_at.isoformat(),
                )
            )
        for m in self.repo.recent_meetings(RECENT_LIMIT):
            items.append(
                ActivityItem(
                    type="meeting",
                    title=m.title or m.audio_filename or "회의록",
                    status=m.status,
                    user_id=m.user_id,
                    created_at=m.created_at.isoformat(),
                )
            )
        for e in self.repo.recent_executions(RECENT_LIMIT):
            items.append(
                ActivityItem(
                    type="workflow",
                    title=f"실행 {e.id[:8]}",
                    status=e.status,
                    user_id=e.user_id,
                    created_at=e.created_at.isoformat(),
                )
            )
        items.sort(key=lambda it: it.created_at, reverse=True)
        return items[:RECENT_LIMIT]

    def _content(self, now: datetime) -> ContentCounts:
        return ContentCounts(
            rag_groups=self.repo.count_rag_groups(),
            rag_documents=self.repo.count_documents(),
            artifacts=self.repo.count_artifacts(),
            api_keys_active=self.repo.count_api_keys(active=True, now=now),
            api_keys_expired=self.repo.count_api_keys(active=False, now=now),
        )

    @staticmethod
    def _status(rows: list[tuple[str, int]]) -> list[StatusCount]:
        return [StatusCount(status=s, count=c) for s, c in rows]
