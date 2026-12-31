import { NextResponse, type NextRequest } from 'next/server';

// 테넌트 path 진입 (ADR-0037 §A3 개정, 플랜 A). `/t/<tenant>/...`로 접속하면 테넌트를
// 쿠키에 저장하고 프리픽스를 제거해 기존 루트 라우트를 그대로 서빙한다(라우트 구조 무변경).
// 로그인/가입 페이지가 쿠키·쿼리에서 테넌트를 읽어 `tenant_path`로 인증한다. 토큰 발급 후에는
// JWT가 테넌트 권위라(users.tenant_id) 프리픽스가 더는 필요 없다.
// Next 16의 proxy 컨벤션(구 middleware). matcher가 `/t/*`만 잡아 그 외 요청엔 개입하지 않는다.
const TENANT_COOKIE = 'tenant_path';

export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const m = pathname.match(/^\/t\/([^/]+)(\/.*)?$/);
  if (!m) return NextResponse.next();
  const tenant = m[1];
  // 테넌트 루트(`/t/acme`)는 로그인으로, 그 외(`/t/acme/login` 등)는 프리픽스만 제거.
  const rest = m[2] && m[2] !== '/' ? m[2] : '/login';
  const url = req.nextUrl.clone();
  url.pathname = rest;
  url.searchParams.set('tenant', tenant);
  const res = NextResponse.rewrite(url);
  res.cookies.set(TENANT_COOKIE, tenant, { path: '/', sameSite: 'lax' });
  return res;
}

export const config = {
  matcher: ['/t/:path*'],
};
