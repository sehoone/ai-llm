import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 사용자용 chat 모델 목록(ADR-0010) — GET /llm-resources/chat-models (인증 사용자).
export type ChatModel = Camel<Schemas['ChatModelResponse']>;

const BASE = 'v1/llm-resources';

export const llmResourceApi = {
  chatModels: async (): Promise<ChatModel[]> =>
    (await api.get<ChatModel[]>(`${BASE}/chat-models`)).data,
};
