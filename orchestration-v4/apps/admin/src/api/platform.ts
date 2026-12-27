import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 교차 테넌트 위임 (ADR-0037 §F3). (대상 테넌트 범위 × capability) — require 'tenant:provision'.
const BASE = 'v1/platform/grants';

export type PlatformGrant = Camel<Schemas['PlatformGrantResponse']>;
export type PlatformGrantInput = Camel<Schemas['PlatformGrantInput']>;

export const platformApi = {
  listGrants: async (userId: number): Promise<PlatformGrant[]> =>
    (await api.get<PlatformGrant[]>(`${BASE}?user_id=${userId}`)).data,
  setGrants: async (
    userId: number,
    grants: PlatformGrantInput[]
  ): Promise<PlatformGrant[]> =>
    (await api.put<PlatformGrant[]>(`${BASE}/${userId}`, { grants })).data,
};
