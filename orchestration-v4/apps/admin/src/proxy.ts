import { NextResponse, type NextRequest } from 'next/server';

// 테넌트 path 진입 (ADR-0037 §A3 개정, 플랜 A). admin은 basePath=/admin.
// `/admin/t/<tenant>` 접속 → 로그인으로 **redirect**하며 `?tenant=<tenant>`를 실어 보낸다.
// redirect라 브라우저 URL에 쿼리가 남아 로그인 페이지가 확실히 읽는다(쿠키 불필요).
// 테넌트 미지정(bare /admin/login)이면 쿼리가 없어 로그인 페이지가 시스템(platform) 테넌트로 처리한다.
export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // basePath(/admin)가 pathname에 포함될 수 있어(호스트/버전별) 둘 다 허용.
  const m = pathname.match(/^(?:\/admin)?\/t\/([^/]+)(?:\/.*)?$/);
  if (!m) return NextResponse.next();
  const tenant = m[1];
  const url = req.nextUrl.clone();
  // basePath(/admin)는 Next가 redirect Location에 자동으로 덧붙이므로 여기선 빼고 지정한다.
  url.pathname = '/login';
  url.search = `?tenant=${encodeURIComponent(tenant)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/t/:path*', '/admin/t/:path*'],
};
