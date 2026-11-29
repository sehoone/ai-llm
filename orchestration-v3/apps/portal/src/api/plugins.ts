import api from './axios';

// plugin 도메인 (ADR-0030). 설치형 능력 번들 + 카테고리 마켓플레이스.
// 사용자는 published 플러그인을 카테고리별로 탐색·설치하고, 설치·활성 플러그인이 기여하는
// 커넥터·도구가 챗에 자동 합성된다(ADR-0022/0030 wiring).
const BASE = 'v1/plugins';

export interface PluginCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  icon: string;
  sortOrder: number;
}

export interface PluginItem {
  id: string;
  itemType: 'connector' | 'skill' | 'rag' | 'tool_policy';
  refId: string | null;
  config: Record<string, unknown>; // 자유형 — case 변환 opaque
  sort: number;
}

export interface Plugin {
  id: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  icon: string;
  color: string;
  version: string;
  status: 'draft' | 'published' | 'deprecated';
  visibility: string;
  sortOrder: number;
  authorId: number | null;
  createdAt: string;
  updatedAt: string | null;
  items: PluginItem[];
  installed: boolean;
  installEnabled: boolean;
}

export interface MarketplaceSection {
  category: PluginCategory | null; // null = 미분류("기타")
  plugins: Plugin[];
}

export interface Installation {
  id: string;
  pluginId: string;
  enabled: boolean;
  installedAt: string;
}

export const pluginsApi = {
  marketplace: async (): Promise<MarketplaceSection[]> =>
    (await api.get<MarketplaceSection[]>(`${BASE}/marketplace`)).data,
  detail: async (id: string): Promise<Plugin> => (await api.get<Plugin>(`${BASE}/${id}`)).data,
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
