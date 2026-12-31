import api from '@/api/axios';
import type { User } from '@/features/users/data/schema';

// 백엔드 응답은 axios 경계에서 camelCase로 변환됨(ADR-0003) — 수기 매핑 불필요.
const BASE = 'v1/users';

export interface UserPage {
  items: User[];
  total: number;
}

export interface UserPageParams {
  limit?: number;
  offset?: number;
  q?: string;
  status?: string;
}

export const usersApi = {
  // 관리 테이블 — 서버 페이지네이션/검색/상태필터 (테넌트 화면과 동형).
  page: async (params: UserPageParams): Promise<UserPage> =>
    (await api.get<UserPage>(BASE, { params })).data,

  // 셀렉터·picker용(공유 대상·소유자 등) — 현재 테넌트 사용자 전체.
  list: async (): Promise<User[]> =>
    (await api.get<User[]>(`${BASE}/options`)).data,

  create: async (data: Partial<User> & { password?: string }): Promise<User> =>
    (await api.post<User>(BASE, data)).data,

  update: async (
    id: string | number,
    data: Partial<User> & { password?: string }
  ): Promise<User> => {
    const { password, ...rest } = data;
    const payload = password ? { ...rest, password } : rest;
    return (await api.patch<User>(`${BASE}/${id}`, payload)).data;
  },

  remove: async (id: string | number): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
};
