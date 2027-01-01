// 테넌트 path를 프론트 URL에 유지 (ADR-0037 §A3 개정, 플랜 C). admin·portal 공통 — 동일 파일.
// 신뢰 원천은 여전히 JWT(토큰); URL 테넌트는 진입·지속·브랜딩용 표식이다.
//
// 순수 함수만 둔다(React·next import 없음) → 미들웨어(proxy)·서버 컴포넌트·클라 어디서나 import 안전.
// 클라 훅·컴포넌트는 `components/tenant-nav.tsx`, 서버 헬퍼는 `lib/tenant-server.ts`.
// 경로값은 모두 **basePath 제거 기준**(usePathname·미들웨어 pathname과 동일 좌표).

const TENANT_RE = /^\/t\/([^/]+)(\/.*)?$/;

/** 경로에서 테넌트 path 추출 — 없으면(플랫폼/기본) null. */
export function tenantFromPathname(pathname: string): string | null {
  return pathname.match(TENANT_RE)?.[1] ?? null;
}

/** 경로에서 `/t/<tenant>` 베이스 추출 — 테넌트 없으면 '' (프리픽스 없음). */
export function tenantBaseFromPathname(pathname: string): string {
  const t = tenantFromPathname(pathname);
  return t ? `/t/${t}` : '';
}

/** 테넌트 path 문자열 → `/t/<tenant>` 베이스 (없으면 ''). 서버 헤더 값용. */
export function tenantBaseFromSlug(path: string | null | undefined): string {
  return path ? `/t/${path}` : '';
}

/** `/t/<tenant>` 프리픽스를 제거한 상대 경로 — active 상태 비교·메뉴 매칭용. */
export function stripTenantBase(pathname: string): string {
  const m = pathname.match(TENANT_RE);
  return m ? m[2] || '/' : pathname;
}

/** 앱 내부 상대 경로에 테넌트 베이스를 붙인다. base가 '' 또는 내부 경로가 아니면 그대로. */
export function joinTenantHref(base: string, href: string): string {
  if (!base || !href.startsWith('/')) return href;
  return href === '/' ? `${base}/` : `${base}${href}`;
}
