import api from './axios'

// plugin 도메인 (ADR-0030). 관리자 저작·발행·거버넌스 + 카테고리 관리.
// 저작은 admin(require_admin), 설치는 portal. 번들은 기존 원시(connector/skill/rag/tool_policy)를 참조만 한다.
const BASE = 'v1/plugins'

export type PluginStatus = 'draft' | 'published' | 'deprecated'
export type PluginItemType = 'connector' | 'skill' | 'rag' | 'tool_policy'

// 프론트는 camelCase — axios 경계(keysToCamel/keysToSnake)가 백엔드 snake와 변환.
// config는 자유형 dict(OPAQUE_KEYS)라 변환 제외 — 값 그대로 보존.
export interface PluginCategory {
  id: string
  slug: string
  name: string
  description: string | null
  icon: string
  sortOrder: number
}

export interface PluginItem {
  id: string
  itemType: PluginItemType
  refId: string | null
  config: Record<string, unknown>
  sort: number
}

export interface PluginItemInput {
  itemType: PluginItemType
  refId?: string | null
  config?: Record<string, unknown>
  sort?: number
}

export interface Plugin {
  id: string
  categoryId: string | null
  name: string
  description: string | null
  icon: string
  color: string
  version: string
  status: PluginStatus
  visibility: string
  sortOrder: number
  authorId: number | null
  createdAt: string
  updatedAt: string | null
  items: PluginItem[]
}

export interface CreatePluginData {
  name: string
  description?: string
  categoryId?: string | null
  icon?: string
  color?: string
  version?: string
  visibility?: string
  sortOrder?: number
}

export type UpdatePluginData = Partial<CreatePluginData> & { status?: PluginStatus }

export interface CategoryData {
  slug: string
  name: string
  description?: string
  icon?: string
  sortOrder?: number
}

export const pluginsApi = {
  // ── categories ──
  listCategories: async (): Promise<PluginCategory[]> =>
    (await api.get<PluginCategory[]>(`${BASE}/categories`)).data,
  createCategory: async (data: CategoryData): Promise<PluginCategory> =>
    (await api.post<PluginCategory>(`${BASE}/categories`, data)).data,
  updateCategory: async (id: string, data: Partial<CategoryData>): Promise<PluginCategory> =>
    (await api.put<PluginCategory>(`${BASE}/categories/${id}`, data)).data,
  deleteCategory: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/categories/${id}`)
  },

  // ── catalog ──
  list: async (): Promise<Plugin[]> => (await api.get<Plugin[]>(BASE)).data,
  get: async (id: string): Promise<Plugin> => (await api.get<Plugin>(`${BASE}/${id}`)).data,
  create: async (data: CreatePluginData): Promise<Plugin> =>
    (await api.post<Plugin>(BASE, data)).data,
  update: async (id: string, data: UpdatePluginData): Promise<Plugin> =>
    (await api.put<Plugin>(`${BASE}/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`)
  },
  setItems: async (id: string, items: PluginItemInput[]): Promise<PluginItem[]> =>
    (await api.put<PluginItem[]>(`${BASE}/${id}/items`, items)).data,
  publish: async (id: string): Promise<Plugin> =>
    (await api.post<Plugin>(`${BASE}/${id}/publish`)).data,
}
