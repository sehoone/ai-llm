import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// access 도메인 (ADR-0034). 사용자 그룹·멤버십 — 공용 접근 제어 primitive(부서·팀).
// grant의 subject로 쓰인다(assistant 가시성 등). 전부 require_admin.
// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003) — 수기 interface 금지.
const BASE = 'v1/groups';

export type Group = Camel<Schemas['UserGroupResponse']>;
export type CreateGroupData = Camel<Schemas['UserGroupCreateRequest']>;
export type UpdateGroupData = Camel<Schemas['UserGroupUpdateRequest']>;

export const groupsApi = {
  list: async (): Promise<Group[]> => (await api.get<Group[]>(BASE)).data,
  create: async (data: CreateGroupData): Promise<Group> =>
    (await api.post<Group>(BASE, data)).data,
  update: async (id: string, data: UpdateGroupData): Promise<Group> =>
    (await api.put<Group>(`${BASE}/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },

  // 멤버십 — user_id 목록 교체
  getMembers: async (id: string): Promise<number[]> =>
    (await api.get<number[]>(`${BASE}/${id}/members`)).data,
  setMembers: async (id: string, userIds: number[]): Promise<number[]> =>
    (await api.put<number[]>(`${BASE}/${id}/members`, { userIds })).data,
};
