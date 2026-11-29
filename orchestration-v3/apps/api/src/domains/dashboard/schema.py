"""dashboard 응답 스키마 (읽기 전용 운영 집계). 토큰/비용은 Langfuse 소관 — 여기선 DB 집계만."""

from pydantic import BaseModel


class KpiCard(BaseModel):
    """상단 요약 카드 하나. delta는 직전 동일 기간 대비 증감(없으면 None)."""

    key: str  # "active_users" | "total_sessions" | ...
    label: str
    value: int
    delta: int | None = None  # 직전 기간 대비 절대 증감
    sublabel: str | None = None  # "성공률 92%" 등 보조 설명


class TrendPoint(BaseModel):
    """일자별 시계열 한 점 (최근 N일)."""

    date: str  # ISO date (YYYY-MM-DD)
    sessions: int
    messages: int
    active_users: int


class ActivityItem(BaseModel):
    """최근 활동 피드 항목 (여러 도메인 혼합)."""

    type: str  # "chat" | "meeting" | "workflow"
    title: str
    status: str | None = None
    user_id: int
    created_at: str  # ISO datetime


class StatusCount(BaseModel):
    """상태별 건수 (파이프라인·실행·승인 분포)."""

    status: str
    count: int


class CountSlice(BaseModel):
    """라벨별 건수 (provider 분포 등)."""

    label: str
    count: int


class ContentCounts(BaseModel):
    """콘텐츠·자산 총계."""

    rag_groups: int
    rag_documents: int
    artifacts: int
    api_keys_active: int
    api_keys_expired: int


class DashboardSummary(BaseModel):
    """대시보드 단일 집계 응답 (GET /api/v1/dashboard/summary)."""

    range_days: int
    kpis: list[KpiCard]
    usage_trend: list[TrendPoint]
    recent: list[ActivityItem]
    providers: list[CountSlice]
    meetings: list[StatusCount]
    user_roles: list[CountSlice]  # 역할별 사용자 수 (거버넌스)
    top_users: list[CountSlice]  # 대화량 상위 사용자 (label=username)
    message_status: list[StatusCount]  # complete vs aborted (중단율)
    content: ContentCounts
