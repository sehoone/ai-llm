import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 멀티테넌시 (ADR-0037 §A6). 테넌트 CRUD·소프트삭제·초기 SYSADMIN 프로비저닝 (플랫폼 전용).
const BASE = 'v1/tenants';

export type Tenant = Camel<Schemas['TenantResponse']>;
export type TenantPage = Camel<Schemas['TenantListResponse']>;
export type TenantCreateData = Camel<Schemas['TenantCreateRequest']>;
export type TenantUpdateData = Camel<Schemas['TenantUpdateRequest']>;
export type ProvisionAdminData = Camel<Schemas['ProvisionAdminRequest']>;

export interface TenantPageParams {
  limit?: number;
  offset?: number;
  q?: string;
  status?: string;
}

export const tenantsApi = {
  // 관리 테이블 — 서버 페이지네이션/검색/상태필터.
  page: async (params: TenantPageParams): Promise<TenantPage> =>
    (await api.get<TenantPage>(BASE, { params })).data,
  // 셀렉터(테넌트 전환기·교차위임 picker)용 — 전체 목록(최소 필드).
  list: async (): Promise<Tenant[]> =>
    (await api.get<Tenant[]>(`${BASE}/options`)).data,
  create: async (data: TenantCreateData): Promise<Tenant> =>
    (await api.post<Tenant>(BASE, data)).data,
  update: async (id: string, data: TenantUpdateData): Promise<Tenant> =>
    (await api.put<Tenant>(`${BASE}/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
  provisionAdmin: async (id: string, data: ProvisionAdminData): Promise<void> => {
    await api.post(`${BASE}/${id}/admins`, data);
  },
};
