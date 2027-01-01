import { redirect } from 'next/navigation';
import { getTenantBase } from '@/lib/tenant-server';

// 로그인 후 진입점은 바로 채팅(claude.ai 패턴). 별도 랜딩 없이 /chat으로(테넌트 베이스 유지).
export default async function HomePage() {
  redirect(`${await getTenantBase()}/chat`);
}
