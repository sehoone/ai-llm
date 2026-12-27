import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 멀티테넌시 (ADR-0037 §A6). 테넌트 CRUD·소프트삭제·초기 SYSADMIN 프로비저닝 (플랫폼 전용).
const BASE = 'v1/tenants';

export type Tenant = Camel<Schemas['TenantResponse']>;
export type TenantCreateData = Camel<Schemas['TenantCreateRequest']>;
export type TenantUpdateData = Camel<Schemas['TenantUpdateRequest']>;
export type ProvisionAdminData = Camel<Schemas['ProvisionAdminRequest']>;

export const tenantsApi = {
  list: async (): Promise<Tenant[]> => (await api.get<Tenant[]>(BASE)).data,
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
