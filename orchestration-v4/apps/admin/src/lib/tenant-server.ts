import { headers } from 'next/headers';
import { tenantBaseFromSlug } from '@/lib/tenant-path';

// 서버 컴포넌트(레이아웃·리다이렉트 페이지)용: proxy가 rewrite하며 주입한 `x-tenant-path` 헤더에서
// `/t/<tenant>` 베이스를 얻는다. admin·portal 공통 — 동일 파일. (ADR-0037 §A3, 플랜 C)
export async function getTenantBase(): Promise<string> {
  return tenantBaseFromSlug((await headers()).get('x-tenant-path'));
}
