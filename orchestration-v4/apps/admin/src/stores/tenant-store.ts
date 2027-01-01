import { create } from 'zustand';
import { getCookie, removeCookie, setCookie } from '@/lib/cookies';
import type { Me } from '@/api/session';

// 테넌트·권한 컨텍스트 (ADR-0037 §G). /auth/me 결과를 보관 — 메뉴·게이트 원천.
// actAsTenant(교차 주체의 작업 대상, §F)는 쿠키 보존 → axios가 X-Act-As-Tenant로 첨부.
const ACT_AS = 'act_as_tenant';

interface TenantState {
  capabilities: string[];
  platformScope: string | string[]; // 'NONE' | 'ALL' | tenantId[]
  tenantId: string | null;
  tenantSlug: string | null;
  tenantPath: string | null; // 세션의 테넌트 진입 주소 — URL `/t/<path>`와 대조(불일치 가드·표시)용
  tenantName: string | null;
  actAsTenant: string | null;
  setMe: (me: Me) => void;
  setActAsTenant: (tenantId: string | null) => void;
  hasCapability: (capability: string) => boolean;
  reset: () => void;
}

export const useTenantStore = create<TenantState>()((set, get) => ({
  capabilities: [],
  platformScope: 'NONE',
  tenantId: null,
  tenantSlug: null,
  tenantPath: null,
  tenantName: null,
  actAsTenant:
    typeof window !== 'undefined' ? getCookie(ACT_AS) || null : null,

  setMe: (me) =>
    set({
      capabilities: me.capabilities ?? [],
      platformScope: me.platformScope ?? 'NONE',
      tenantId: me.tenantId ?? null,
      tenantSlug: me.tenantSlug ?? null,
      tenantPath: me.tenantPath ?? null,
      tenantName: me.tenantName ?? null,
    }),

  setActAsTenant: (tenantId) =>
    set(() => {
      if (typeof window !== 'undefined') {
        if (tenantId) setCookie(ACT_AS, tenantId);
        else removeCookie(ACT_AS);
      }
      return { actAsTenant: tenantId };
    }),

  hasCapability: (capability) => get().capabilities.includes(capability),

  reset: () =>
    set(() => {
      if (typeof window !== 'undefined') removeCookie(ACT_AS);
      return {
        capabilities: [],
        platformScope: 'NONE',
        tenantId: null,
        tenantSlug: null,
        tenantPath: null,
        tenantName: null,
        actAsTenant: null,
      };
    }),
}));
