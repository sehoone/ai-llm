import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { isTokenExpired } from '@/lib/auth';
import { getTenantBase } from '@/lib/tenant-server';
import { AppShell } from '@/components/layout/app-shell';

// 인증 게이트(ADR-0020): access_token 쿠키가 없거나 만료됐으면 로그인으로. admin의 (authenticated)과 동일.
// 서명 검증은 아니고 exp만 확인(UI 게이트) — 최종 검증은 api가 401로 판정하고 axios가 재로그인 유도.
// 미인증 시 같은 테넌트 로그인으로 복귀(URL이 테넌트 원천, ADR-0037 §A3). 인증 통과 후에는 고정 앱 셸.
export default async function AuthenticatedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const token = (await cookies()).get('access_token')?.value;
  if (!token || isTokenExpired(token)) redirect(`${await getTenantBase()}/login`);
  return <AppShell>{children}</AppShell>;
}
