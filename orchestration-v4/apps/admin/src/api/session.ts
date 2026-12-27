import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 현재 세션 — 사용자 + 테넌트·권한·교차범위 (ADR-0037 §G2). 메뉴·게이트의 단일 원천.
export type Me = Camel<Schemas['MeResponse']>;

export const sessionApi = {
  me: async (): Promise<Me> => (await api.get<Me>('v1/auth/me')).data,
};
