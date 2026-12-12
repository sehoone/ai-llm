import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 응답·요청 모두 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003) — 수기 interface 금지.
export type ApiKey = Camel<Schemas['ApiKeyResponse']>;
export type CreateApiKeyRequest = Camel<Schemas['ApiKeyCreateRequest']>;

const BASE = 'v1/api-keys';

export const apiKeysApi = {
  list: async (): Promise<ApiKey[]> => (await api.get<ApiKey[]>(BASE)).data,

  create: async (data: CreateApiKeyRequest): Promise<ApiKey> =>
    (await api.post<ApiKey>(BASE, data)).data,

  remove: async (id: number): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
};
