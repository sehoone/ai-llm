import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// RAG 지식베이스 그룹(ADR-0012) — 챗에 group_id로 컨텍스트 사전 주입(ADR-0039).
export type RagGroup = Camel<Schemas['GroupResponse']>;
export type RagSearchResult = Camel<Schemas['SearchResultItem']>;

const BASE = 'v1/rag';

export const ragApi = {
  listGroups: async (): Promise<RagGroup[]> =>
    (await api.get<RagGroup[]>(`${BASE}/groups`)).data,

  // 교차-그룹 검색 (ADR-0039 A4b) — 접근 가능한(소유 ∪ 공유) 모든 그룹을 가로지른다.
  searchAccessible: async (
    query: string,
    limit = 8
  ): Promise<RagSearchResult[]> =>
    (
      await api.post<RagSearchResult[]>(`${BASE}/search/accessible`, {
        query,
        limit,
      })
    ).data,
};
