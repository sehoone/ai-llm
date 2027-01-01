'use client';

import NextLink from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useMemo, type ComponentProps } from 'react';
import { joinTenantHref, tenantBaseFromPathname } from '@/lib/tenant-path';

// 테넌트 인지 내비 primitive (ADR-0037 §A3). admin·portal 공통 — 동일 파일.
// 호출부는 테넌트를 의식하지 않고 내부 경로(`/users`)만 쓰고, 여기서 `/t/<tenant>`를 자동 프리픽스한다.

/** 현재 URL의 `/t/<tenant>` 베이스 (테넌트 없으면 ''). */
export function useTenantBase(): string {
  return tenantBaseFromPathname(usePathname() ?? '');
}

type TenantLinkProps = Omit<ComponentProps<typeof NextLink>, 'href'> & {
  href: string;
};

/** next/link 드롭인 대체 — href를 현재 테넌트 베이스로 자동 프리픽스. */
export function TenantLink({ href, ...props }: TenantLinkProps) {
  const base = useTenantBase();
  return <NextLink href={joinTenantHref(base, href)} {...props} />;
}

/** useRouter 래퍼 — push/replace/prefetch가 내부 경로를 테넌트 베이스로 자동 프리픽스. */
export function useTenantRouter() {
  const router = useRouter();
  const base = useTenantBase();
  const push = useCallback(
    (href: string) => router.push(joinTenantHref(base, href)),
    [router, base]
  );
  const replace = useCallback(
    (href: string) => router.replace(joinTenantHref(base, href)),
    [router, base]
  );
  const prefetch = useCallback(
    (href: string) => router.prefetch(joinTenantHref(base, href)),
    [router, base]
  );
  return useMemo(
    () => ({
      push,
      replace,
      prefetch,
      back: () => router.back(),
      forward: () => router.forward(),
      refresh: () => router.refresh(),
    }),
    [router, push, replace, prefetch]
  );
}
