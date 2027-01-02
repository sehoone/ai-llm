import { create } from 'zustand';
import { removeCookie } from '@/lib/cookies';
import type { Me } from '@/api/session';

// 테넌트·권한 컨텍스트 (ADR-0037 §G). /auth/me 결과를 보관 — 메뉴·게이트 원천.
// actAsTenant(교차 주체의 작업 대상, §F)는 **sessionStorage**에 보존한다(쿠키 아님) → axios가
// X-Act-As-Tenant로 첨부. sessionStorage라 탭을 닫거나 새 탭을 열면 자동 초기화되어(홈 컨텍스트로),
// stale 선택이 세션·재시작을 넘어 들러붙지 않는다(쿠키 시절 회귀 방지). 새로고침(F5)엔 유지된다.
// 서버는 이 값을 쿠키로 읽지 않고 헤더(X-Act-As-Tenant)만 보므로 클라 전용 저장으로 충분하다.
const ACT_AS = 'act_as_tenant';

// 레거시 정리 — 과거 쿠키로 저장하던 시절의 잔재가 남아 있으면 제거(best-effort, 1회).
if (typeof document !== 'undefined') removeCookie(ACT_AS);

function readActAs(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(ACT_AS);
  } catch {
    return null;
  }
}

function writeActAs(id: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (id) window.sessionStorage.setItem(ACT_AS, id);
    else window.sessionStorage.removeItem(ACT_AS);
  } catch {
    /* sessionStorage 접근 불가(프라이버시 모드 등) — 무시 */
  }
}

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
  actAsTenant: readActAs(),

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
      writeActAs(tenantId);
      return { actAsTenant: tenantId };
    }),

  hasCapability: (capability) => get().capabilities.includes(capability),

  reset: () =>
    set(() => {
      writeActAs(null);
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
