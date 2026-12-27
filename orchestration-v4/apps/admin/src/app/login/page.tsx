'use client';

import { useState } from 'react';
import axios from 'axios';
import { useRouter, useSearchParams } from 'next/navigation';
import { sessionApi } from '@/api/session';
import { useAuthStore } from '@/stores/auth-store';
import { useTenantStore } from '@/stores/tenant-store';
import { isAdminRole } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/password-input';

// 백엔드가 ID/PW를 검증하고 JWT(HS256)를 발급 (ADR-0003 전환, 자체 로그인).
// 인터셉터의 전역 401 처리를 피하려고 로그인 요청은 기본 axios로 직접 호출한다.
const LOGIN_URL = `${process.env.NEXT_PUBLIC_API_URL || ''}/api/v1/auth/login`;

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { auth } = useAuthStore();

  const [tenantSlug, setTenantSlug] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const setMe = useTenantStore((s) => s.setMe);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      // 테넌트 식별 (ADR-0037 §A3) — slug 미입력 시 백엔드가 기본 테넌트로 해석.
      // 기본 axios라 인터셉터(camel→snake) 미적용 → snake 키로 직접 전송.
      const res = await axios.post(LOGIN_URL, {
        tenant_slug: tenantSlug || undefined,
        username,
        password,
      });
      // ApiResponse<T> 래퍼 → data 언랩 (기본 axios라 수동)
      const data = res.data?.data ?? res.data;
      auth.setSession(data.access_token);
      // 테넌트·권한 컨텍스트 로드 (§G2). admin 접근은 관리 capability 보유 또는 admin 역할.
      const me = await sessionApi.me();
      const hasAdminAccess =
        isAdminRole(data.user?.role) || (me.capabilities?.length ?? 0) > 0;
      if (!hasAdminAccess) {
        auth.reset();
        setError('관리 권한이 있는 계정만 접근할 수 있습니다.');
        setLoading(false);
        return;
      }
      setMe(me);
      const returnTo = searchParams.get('redirect') || '/';
      router.replace(returnTo);
    } catch (err) {
      logger.error({ err }, '로그인 실패');
      setError('아이디 또는 비밀번호가 올바르지 않습니다.');
      setLoading(false);
    }
  }

  return (
    <div className='flex min-h-svh items-center justify-center p-4'>
      <form
        onSubmit={onSubmit}
        className='w-full max-w-sm space-y-6 rounded-lg border bg-card p-8 shadow-sm'
      >
        <div className='space-y-1 text-center'>
          <h1 className='text-xl font-semibold'>로그인</h1>
          <p className='text-sm text-muted-foreground'>
            계정 정보로 로그인하세요.
          </p>
        </div>

        <div className='space-y-2'>
          <Label htmlFor='tenant'>회사(테넌트)</Label>
          <Input
            id='tenant'
            autoComplete='organization'
            placeholder='비우면 기본 테넌트'
            value={tenantSlug}
            onChange={(e) => setTenantSlug(e.target.value)}
            disabled={loading}
          />
        </div>

        <div className='space-y-2'>
          <Label htmlFor='username'>아이디</Label>
          <Input
            id='username'
            autoComplete='username'
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={loading}
            required
          />
        </div>

        <div className='space-y-2'>
          <Label htmlFor='password'>비밀번호</Label>
          <PasswordInput
            id='password'
            autoComplete='current-password'
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={loading}
            required
          />
        </div>

        {error && <p className='text-sm text-destructive'>{error}</p>}

        <Button type='submit' className='w-full' disabled={loading}>
          {loading ? '로그인 중…' : '로그인'}
        </Button>
      </form>
    </div>
  );
}
