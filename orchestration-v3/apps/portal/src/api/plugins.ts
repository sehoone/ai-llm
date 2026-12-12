import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// plugin 도메인 (ADR-0030). 설치형 능력 번들 + 카테고리 마켓플레이스.
// 사용자는 published 플러그인을 카테고리별로 탐색·설치하고, 설치·활성 플러그인이 기여하는
// 커넥터·도구가 챗에 자동 합성된다(ADR-0022/0030 wiring).
// DTO는 생성 스키마 파생(ADR-0003) + axios 경계 camelCase 변환. config는 자유형 dict라 값 보존.
const BASE = 'v1/plugins';

// 백엔드 status/item_type는 str — 프론트 전용 리터럴 union으로 좁혀 쓴다(select·switch 내로잉).
export type PluginStatus = 'draft' | 'published' | 'deprecated';
export type PluginItemType = 'connector' | 'skill' | 'rag' | 'tool_policy';

export type PluginCategory = Camel<Schemas['CategoryResponse']>;
export type PluginItem = Omit<
  Camel<Schemas['PluginItemResponse']>,
  'itemType'
> & {
  itemType: PluginItemType;
};
// items는 스키마상 optional(items?)이지만 백엔드가 항상 직렬화([] 기본) → required로 좁히고,
// 요소도 itemType union을 가진 PluginItem으로 교체(스키마 파생은 itemType: string).
export type Plugin = Omit<
  Camel<Schemas['PluginResponse']>,
  'status' | 'items'
> & {
  status: PluginStatus;
  items: PluginItem[];
};

// MarketplaceSection은 위 Plugin(status union)을 재사용 — 생성 스키마 직접 파생 시 status 내로잉이 풀린다.
export interface MarketplaceSection {
  category: PluginCategory | null; // null = 미분류("기타")
  plugins: Plugin[];
}

export type Installation = Camel<Schemas['InstallationResponse']>;

export const pluginsApi = {
  marketplace: async (): Promise<MarketplaceSection[]> =>
    (await api.get<MarketplaceSection[]>(`${BASE}/marketplace`)).data,
  detail: async (id: string): Promise<Plugin> =>
    (await api.get<Plugin>(`${BASE}/${id}`)).data,
  installed: async (): Promise<Installation[]> =>
    (await api.get<Installation[]>(`${BASE}/installed`)).data,
  categories: async (): Promise<PluginCategory[]> =>
    (await api.get<PluginCategory[]>(`${BASE}/categories`)).data,
  install: async (id: string): Promise<Installation> =>
    (await api.post<Installation>(`${BASE}/${id}/install`)).data,
  uninstall: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}/install`);
  },
  toggle: async (id: string, enabled: boolean): Promise<Installation> =>
    (await api.put<Installation>(`${BASE}/${id}/install`, { enabled })).data,
};
