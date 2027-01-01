import { NextResponse, type NextRequest } from 'next/server';

// 테넌트 path를 URL에 유지 (ADR-0037 §A3 개정, 플랜 C). admin basePath=/admin.
// `/admin/t/<tenant>/<rest>` 를 내부적으로 `/admin/<rest>`로 **rewrite**한다(브라우저 URL은 유지).
// 테넌트 path는 `x-tenant-path` 헤더로 주입 → 서버 컴포넌트가 읽는다(가드·불일치 체크).
// 신뢰 원천은 여전히 JWT(토큰) — URL 테넌트는 진입·지속·브랜딩용 표식일 뿐이라 API는 나누지 않는다.
// 플랫폼(테넌트 미지정)은 프리픽스 없이 `/admin/*` 그대로 통과.
//
// matcher가 `/t/...`만 잡으므로 `/api`·`_next`·정적자산은 영향받지 않는다.
export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // basePath(/admin)는 보통 미들웨어 pathname에서 제거되지만, 호스트/버전별로 포함될 수 있어 둘 다 허용.
  const m = pathname.match(/^(\/admin)?\/t\/([^/]+)(\/.*)?$/);
  if (!m) return NextResponse.next();
  const [, adminPrefix, tenant, tail] = m;
  const url = req.nextUrl.clone();
  url.pathname = `${adminPrefix ?? ''}${tail || '/'}`;
  const headers = new Headers(req.headers);
  headers.set('x-tenant-path', tenant);
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  matcher: ['/t/:path*', '/admin/t/:path*'],
};
