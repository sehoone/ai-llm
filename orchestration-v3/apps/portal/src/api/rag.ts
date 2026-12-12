import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// RAG 지식베이스 그룹(ADR-0012) — 챗에 rag_group(이름)으로 컨텍스트 사전 주입.
export type RagGroup = Camel<Schemas['GroupResponse']>;

const BASE = 'v1/rag';

export const ragApi = {
  listGroups: async (): Promise<RagGroup[]> =>
    (await api.get<RagGroup[]>(`${BASE}/groups`)).data,
};
