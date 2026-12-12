import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 응답·요청 DTO는 백엔드 생성 스키마에서 파생(ADR-0003). camelCase 변환은 axios 경계가 전담.
export type ChatModel = Camel<Schemas['ChatModelResponse']>;
export type LlmResource = Camel<Schemas['LlmResourceResponse']>;
export type LlmResourceCreate = Camel<Schemas['LlmResourceCreateRequest']>;
export type LlmResourceUpdate = Camel<Schemas['LlmResourceUpdateRequest']>;

const BASE = 'v1/llm-resources';

export const llmResourceApi = {
  chatModels: async (): Promise<ChatModel[]> =>
    (await api.get<ChatModel[]>(`${BASE}/chat-models`)).data,
  list: async (): Promise<LlmResource[]> =>
    (await api.get<LlmResource[]>(BASE)).data,
  create: async (body: LlmResourceCreate): Promise<LlmResource> =>
    (await api.post<LlmResource>(BASE, body)).data,
  update: async (id: number, body: LlmResourceUpdate): Promise<LlmResource> =>
    (await api.patch<LlmResource>(`${BASE}/${id}`, body)).data,
  toggle: async (id: number): Promise<LlmResource> =>
    (await api.patch<LlmResource>(`${BASE}/${id}/toggle`)).data,
  remove: async (id: number): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
};
