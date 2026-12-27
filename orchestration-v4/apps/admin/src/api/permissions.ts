import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// capability 카탈로그 (ADR-0037 §B1·§I5) — 역할·메뉴 편집기 매트릭스의 단일 소스(DB, 내장+커스텀).
// 동적 권한: 관리(manage)는 PLATFORM_ADMIN이 커스텀 권한을 CRUD. 백엔드가 진실원(프론트 하드코딩 금지).
const BASE = 'v1/permissions';

export type Capability = Camel<Schemas['CapabilityResponse']>;
export type Permission = Camel<Schemas['PermissionResponse']>;
export type PermissionCreateData = Camel<Schemas['PermissionCreateRequest']>;
export type PermissionUpdateData = Camel<Schemas['PermissionUpdateRequest']>;

export const permissionsApi = {
  // 편집기 매트릭스용 카탈로그(capability/group/scope/label).
  catalog: async (): Promise<Capability[]> => (await api.get<Capability[]>(BASE)).data,

  // 권한 카탈로그 관리 (require 'permission:manage').
  list: async (): Promise<Permission[]> =>
    (await api.get<Permission[]>(`${BASE}/manage`)).data,
  create: async (data: PermissionCreateData): Promise<Permission> =>
    (await api.post<Permission>(`${BASE}/manage`, data)).data,
  update: async (code: string, data: PermissionUpdateData): Promise<Permission> =>
    (await api.put<Permission>(`${BASE}/manage/${code}`, data)).data,
  remove: async (code: string): Promise<void> => {
    await api.delete(`${BASE}/manage/${code}`);
  },
};
