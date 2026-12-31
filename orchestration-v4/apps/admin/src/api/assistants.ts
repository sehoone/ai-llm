import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// assistant 도메인 (ADR-0033). admin 저작 독립 챗 서비스(한정 이용).
// 저작·발행·grant는 require_admin. 가시성은 범용 grant(ADR-0034, resource_type='assistant')에 위임.
// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003) — 수기 interface 금지.
const BASE = 'v1/assistants';

export type AssistantStatus = 'draft' | 'published' | 'deprecated';

export type Assistant = Camel<Schemas['AssistantResponse']>;
export type AssistantItem = Camel<Schemas['AssistantItemResponse']>;
export type AssistantItemInput = Camel<Schemas['AssistantItemInput']>;
export type CreateAssistantData = Camel<Schemas['AssistantCreateRequest']>;
export type UpdateAssistantData = Camel<Schemas['AssistantUpdateRequest']>;

// 가시성 grant (access 공용). subjectType: all | role | user | organization.
export type Grant = Camel<Schemas['GrantResponse']>;
export type GrantInput = Camel<Schemas['GrantInput']>;

export const assistantsApi = {
  list: async (): Promise<Assistant[]> =>
    (await api.get<Assistant[]>(BASE)).data,
  get: async (id: string): Promise<Assistant> =>
    (await api.get<Assistant>(`${BASE}/${id}`)).data,
  create: async (data: CreateAssistantData): Promise<Assistant> =>
    (await api.post<Assistant>(BASE, data)).data,
  update: async (id: string, data: UpdateAssistantData): Promise<Assistant> =>
    (await api.put<Assistant>(`${BASE}/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
  setItems: async (
    id: string,
    items: AssistantItemInput[]
  ): Promise<AssistantItem[]> =>
    (await api.put<AssistantItem[]>(`${BASE}/${id}/items`, items)).data,
  publish: async (id: string): Promise<Assistant> =>
    (await api.post<Assistant>(`${BASE}/${id}/publish`)).data,

  // 가시성 grant (어시스턴트별)
  listGrants: async (id: string): Promise<Grant[]> =>
    (await api.get<Grant[]>(`${BASE}/${id}/grants`)).data,
  setGrants: async (id: string, grants: GrantInput[]): Promise<void> => {
    await api.put(`${BASE}/${id}/grants`, { grants });
  },

  // 전체접근 정책 (wildcard grant). SYSADMIN은 암묵이라 여기 미포함.
  getAccessPolicy: async (): Promise<Grant[]> =>
    (await api.get<Grant[]>(`${BASE}/access-policy`)).data,
  setAccessPolicy: async (grants: GrantInput[]): Promise<void> => {
    await api.put(`${BASE}/access-policy`, { grants });
  },
};
