import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 테넌트 RBAC (ADR-0037 §B·§I1). 역할 CRUD·capability 편집·사용자 배정 (require 'role:manage').
// capability 카탈로그는 백엔드 단일 소스(§I5) — 프론트 하드코딩 금지.
const BASE = 'v1/roles';

export type Role = Camel<Schemas['RoleResponse']>;
export type RoleCreateData = Camel<Schemas['RoleCreateRequest']>;
export type RoleUpdateData = Camel<Schemas['RoleUpdateRequest']>;

export const rolesApi = {
  list: async (): Promise<Role[]> => (await api.get<Role[]>(BASE)).data,
  create: async (data: RoleCreateData): Promise<Role> =>
    (await api.post<Role>(BASE, data)).data,
  update: async (id: string, data: RoleUpdateData): Promise<Role> =>
    (await api.put<Role>(`${BASE}/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
  assign: async (userId: number, roleId: string): Promise<void> => {
    await api.put(`${BASE}/assign`, { userId, roleId });
  },
};
