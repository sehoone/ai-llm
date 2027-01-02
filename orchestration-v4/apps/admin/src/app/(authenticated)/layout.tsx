import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { isTokenExpired, tokenHasAdminRole } from '@/lib/auth';
import { getTenantBase } from '@/lib/tenant-server';
import { type Collapsible, type Variant } from '@/context/layout-provider';
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout';

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();
  // proxy가 rewrite하며 주입한 테넌트 path(`/t/<tenant>`) — 미인증 시 같은 테넌트 로그인으로 복귀(ADR-0037 §A3).
  // 콜드 로드(쿠키 만료·직접 URL 진입)에서도 URL이 원천이라 테넌트가 유지된다.
  const base = await getTenantBase();

  const token = cookieStore.get('access_token');
  // 쿠키가 없거나 JWT가 만료됐으면 로그인으로 — 만료 토큰 쿠키가 남아도 화면을 유지하지 않는다.
  if (!token || isTokenExpired(token.value)) {
    redirect(`${base}/login`);
  }
  // admin은 SYSADMIN만. admin·portal이 같은 호스트라 access_token 쿠키가 공유될 수 있어
  // (portal USER가 /admin 접근) 토큰 존재만으로는 부족 — 역할 클레임까지 검증한다. (백엔드도
  // require_admin=SYSADMIN로 API를 강제하므로 이건 UI 게이트·UX.)
  if (!tokenHasAdminRole(token.value)) {
    redirect(`${base}/login`);
  }

  const defaultOpen = cookieStore.get('sidebar_state')?.value !== 'false';
  const defaultCollapsible =
    (cookieStore.get('layout_collapsible')?.value as Collapsible) || 'icon';
  const defaultVariant =
    (cookieStore.get('layout_variant')?.value as Variant) || 'inset';

  return (
    <AuthenticatedLayout
      defaultOpen={defaultOpen}
      defaultCollapsible={defaultCollapsible}
      defaultVariant={defaultVariant}
    >
      {children}
    </AuthenticatedLayout>
  );
}
