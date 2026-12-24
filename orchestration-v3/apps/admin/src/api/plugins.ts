import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// plugin 도메인 (ADR-0030). 관리자 저작·발행·거버넌스 + 카테고리 관리.
// 저작은 admin(require_admin), 설치는 portal. 번들은 기존 원시(connector/skill/rag/tool_policy)를 참조만 한다.
// DTO는 생성 스키마 파생(ADR-0003) + axios 경계 camelCase 변환. config는 자유형 dict(OPAQUE_KEYS)라 값 보존.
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
export type PluginItemInput = Omit<
  Camel<Schemas['PluginItemInput']>,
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

// 요청 DTO: 스키마상 백엔드 default가 붙은 필드(sortOrder 등)는 클라이언트에선 optional로 둔다.
export type CreatePluginData = Omit<
  Camel<Schemas['PluginCreateRequest']>,
  'sortOrder'
> & {
  sortOrder?: number;
};
export type UpdatePluginData = Partial<CreatePluginData> & {
  status?: PluginStatus;
};
export type CategoryData = Omit<
  Camel<Schemas['CategoryCreateRequest']>,
  'icon' | 'sortOrder'
> & {
  icon?: string;
  sortOrder?: number;
};

export const pluginsApi = {
  // ── categories ──
  listCategories: async (): Promise<PluginCategory[]> =>
    (await api.get<PluginCategory[]>(`${BASE}/categories`)).data,
  createCategory: async (data: CategoryData): Promise<PluginCategory> =>
    (await api.post<PluginCategory>(`${BASE}/categories`, data)).data,
  updateCategory: async (
    id: string,
    data: Partial<CategoryData>
  ): Promise<PluginCategory> =>
    (await api.put<PluginCategory>(`${BASE}/categories/${id}`, data)).data,
  deleteCategory: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/categories/${id}`);
  },

  // ── catalog ──
  list: async (): Promise<Plugin[]> => (await api.get<Plugin[]>(BASE)).data,
  get: async (id: string): Promise<Plugin> =>
    (await api.get<Plugin>(`${BASE}/${id}`)).data,
  create: async (data: CreatePluginData): Promise<Plugin> =>
    (await api.post<Plugin>(BASE, data)).data,
  update: async (id: string, data: UpdatePluginData): Promise<Plugin> =>
    (await api.put<Plugin>(`${BASE}/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
  setItems: async (
    id: string,
    items: PluginItemInput[]
  ): Promise<PluginItem[]> =>
    (await api.put<PluginItem[]>(`${BASE}/${id}/items`, items)).data,
  publish: async (id: string): Promise<Plugin> =>
    (await api.post<Plugin>(`${BASE}/${id}/publish`)).data,
};
