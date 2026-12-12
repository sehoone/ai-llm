import api from '@/api/axios';
import type { User } from '@/features/users/data/schema';

// 백엔드 응답은 axios 경계에서 camelCase로 변환됨(ADR-0003) — 수기 매핑 불필요.
const BASE = 'v1/users';

export const usersApi = {
  list: async (): Promise<User[]> => {
    const data = (await api.get<User[] | { content: User[] }>(BASE)).data;
    return Array.isArray(data) ? data : data.content;
  },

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
