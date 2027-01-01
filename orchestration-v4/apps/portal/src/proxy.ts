import { NextResponse, type NextRequest } from 'next/server';

// 테넌트 path를 URL에 유지 (ADR-0037 §A3 개정, 플랜 C). admin과 동형 — portal은 basePath 없음.
// `/t/<tenant>/<rest>` 를 내부 `/<rest>`로 **rewrite**(브라우저 URL은 유지), 테넌트 path는
// `x-tenant-path` 헤더로 주입 → 서버 컴포넌트가 읽는다. 신뢰 원천은 여전히 JWT(토큰).
// 기본(테넌트 미지정)은 프리픽스 없이 `/*` 그대로 통과. matcher가 `/t/*`만 잡는다.
export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const m = pathname.match(/^\/t\/([^/]+)(\/.*)?$/);
  if (!m) return NextResponse.next();
  const [, tenant, tail] = m;
  const url = req.nextUrl.clone();
  url.pathname = tail || '/';
  const headers = new Headers(req.headers);
  headers.set('x-tenant-path', tenant);
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  matcher: ['/t/:path*'],
};
