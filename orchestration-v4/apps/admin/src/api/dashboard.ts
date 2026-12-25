import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003) — 수기 interface 금지.
export type DashboardSummary = Camel<Schemas['DashboardSummary']>;
export type KpiCard = Camel<Schemas['KpiCard']>;
export type TrendPoint = Camel<Schemas['TrendPoint']>;
export type ActivityItem = Camel<Schemas['ActivityItem']>;
export type StatusCount = Camel<Schemas['StatusCount']>;
export type CountSlice = Camel<Schemas['CountSlice']>;

const BASE = 'v1/dashboard';

export const dashboardApi = {
  summary: async (days = 30): Promise<DashboardSummary> =>
    (await api.get<DashboardSummary>(`${BASE}/summary`, { params: { days } }))
      .data,
};
