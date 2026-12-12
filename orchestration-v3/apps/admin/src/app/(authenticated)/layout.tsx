import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { tokenHasAdminRole } from '@/lib/auth';
import { type Collapsible, type Variant } from '@/context/layout-provider';
import { AuthenticatedLayout } from '@/components/layout/authenticated-layout';

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();

  const token = cookieStore.get('access_token');
  if (!token) {
    redirect('/login');
  }
  // admin은 SYSADMIN만. admin·portal이 같은 호스트라 access_token 쿠키가 공유될 수 있어
  // (portal USER가 /admin 접근) 토큰 존재만으로는 부족 — 역할 클레임까지 검증한다. (백엔드도
  // require_admin=SYSADMIN로 API를 강제하므로 이건 UI 게이트·UX.)
  if (!tokenHasAdminRole(token.value)) {
    redirect('/login');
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
