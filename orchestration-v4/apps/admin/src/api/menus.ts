import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 메뉴 (ADR-0037 §H). 공통 템플릿 — 트리 조회(capability 필터) + 관리 CRUD(require 'menu:manage').
const BASE = 'v1/menus';

export type MenuNode = Camel<Schemas['MenuNode']>;
export type MenuItem = Camel<Schemas['MenuResponse']>;
export type MenuCreateData = Camel<Schemas['MenuCreateRequest']>;
export type MenuUpdateData = Camel<Schemas['MenuUpdateRequest']>;

export const menusApi = {
  tree: async (): Promise<MenuNode[]> => (await api.get<MenuNode[]>(BASE)).data,
  list: async (): Promise<MenuItem[]> =>
    (await api.get<MenuItem[]>(`${BASE}/manage`)).data,
  create: async (data: MenuCreateData): Promise<MenuItem> =>
    (await api.post<MenuItem>(`${BASE}/manage`, data)).data,
  update: async (id: string, data: MenuUpdateData): Promise<MenuItem> =>
    (await api.put<MenuItem>(`${BASE}/manage/${id}`, data)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/manage/${id}`);
  },
};
