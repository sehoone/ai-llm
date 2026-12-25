from fastapi import APIRouter, Depends, Query
from sqlmodel import Session

from src.core.db import get_session
from src.core.response import ApiResponse
from src.domains.auth.dependencies import require_admin
from src.domains.dashboard.schema import DashboardSummary
from src.domains.dashboard.service import DashboardService
from src.domains.user.model import User

router = APIRouter()


@router.get("/summary", response_model=ApiResponse[DashboardSummary])
def get_summary(
    days: int = Query(default=30, ge=1, le=365, description="시계열·증감 기준 기간(일)"),
    _: User = Depends(require_admin),
    session: Session = Depends(get_session),
) -> ApiResponse[DashboardSummary]:
    """관리자 대시보드 집계 — KPI·사용량 시계열·분포·최근 활동 (읽기 전용, DB 집계)."""
    return ApiResponse.ok(DashboardService(session).summary(days))
