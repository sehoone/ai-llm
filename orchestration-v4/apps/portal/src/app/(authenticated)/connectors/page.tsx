import { redirect } from 'next/navigation';
import { getTenantBase } from '@/lib/tenant-server';

// 커넥터 관리는 플러그인 화면의 "내 연결" 탭으로 통합됐다(ADR-0022/0030 UX 통합).
// 기존 /connectors 링크·북마크 호환을 위해 /plugins로 리다이렉트한다(테넌트 베이스 유지).
export default async function ConnectorsPage() {
  redirect(`${await getTenantBase()}/plugins`);
}
