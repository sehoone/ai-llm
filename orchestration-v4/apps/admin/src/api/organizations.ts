import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// access 도메인 (ADR-0034·0040). 계층형 조직·멤버십 — 공용 접근 제어 primitive(본부>부서>팀).
// 테넌트 하위(tenant_id 스코프). parentId=null=테넌트 직속 루트. grant의 subject로 쓰인다.
// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003) — 수기 interface 금지.
const BASE = 'v1/organizations';

export type Organization = Camel<Schemas['OrganizationResponse']>;
export type CreateOrganizationData = Camel<Schemas['OrganizationCreateRequest']>;
export type UpdateOrganizationData = Camel<Schemas['OrganizationUpdateRequest']>;

export const organizationsApi = {
  list: async (): Promise<Organization[]> => (await api.get<Organization[]>(BASE)).data,
  create: async (data: CreateOrganizationData): Promise<Organization> =>
    (await api.post<Organization>(BASE, data)).data,
  update: async (id: string, data: UpdateOrganizationData): Promise<Organization> =>
    (await api.put<Organization>(`${BASE}/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },

  // 멤버십 — user_id 목록 교체
  getMembers: async (id: string): Promise<number[]> =>
    (await api.get<number[]>(`${BASE}/${id}/members`)).data,
  setMembers: async (id: string, userIds: number[]): Promise<number[]> =>
    (await api.put<number[]>(`${BASE}/${id}/members`, { userIds })).data,
};
