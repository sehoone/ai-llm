'use client';

import { Suspense, useEffect, useState } from 'react';
import axios from 'axios';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { sessionApi } from '@/api/session';
import { tenantBaseFromPathname, tenantFromPathname } from '@/lib/tenant-path';
import { useAuthStore } from '@/stores/auth-store';
import { useTenantStore } from '@/stores/tenant-store';
import { useMounted } from '@/hooks/use-mounted';
import { isAdminRole } from '@/lib/auth';
import { logger } from '@/lib/logger';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/password-input';

// 백엔드가 ID/PW를 검증하고 JWT(HS256)를 발급 (ADR-0003 전환, 자체 로그인).
// 인터셉터의 전역 401 처리를 피하려고 로그인 요청은 기본 axios로 직접 호출한다.
// 테넌트는 URL path `/admin/t/<tenant>/login`에 상주한다(ADR-0037 §A3 개정, 플랜 C).
// proxy가 rewrite로 실제 라우트(/login)를 서빙하지만 브라우저 경로는 테넌트 path를 유지하므로,
// 로그인 페이지는 usePathname에서 테넌트를 읽는다. 로그아웃·401도 이 URL 베이스를 보존한다.
// admin은 테넌트 미지정(bare /admin)이면 **시스템(platform) 테넌트**로 인증한다(플랫폼 운영 콘솔).
const API_BASE = process.env.NEXT_PUBLIC_API_URL || '';
const LOGIN_URL = `${API_BASE}/api/v1/auth/login`;
const PLATFORM_SLUG = 'platform';

function LoginForm() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { auth } = useAuthStore();
  const setMe = useTenantStore((s) => s.setMe);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 테넌트 식별자는 URL path `/t/<tenant>`에서 파생한다(쿠키·쿼리 없음).
  // path가 없으면 테넌트 미지정 → 시스템(platform) 테넌트로 로그인(admin 기본값).
  const tenant = tenantFromPathname(pathname ?? '');
  const [companyName, setCompanyName] = useState<string | null>(null);
  // 존재하지 않는 테넌트 path로 진입하면 로그인 폼 대신 안내를 띄운다.
  const [invalidTenant, setInvalidTenant] = useState(false);
  // hydration 안전: 마운트 전에는 항상 checking=true(서버/클라 동일한 null 렌더). 마운트 후에는
  // 테넌트 미지정이면 즉시 노출, 있으면 브랜딩 조회가 끝날 때까지 대기.
  const mounted = useMounted();
  const [brandingResolved, setBrandingResolved] = useState(false);
  const checking = !mounted || (!!tenant && !brandingResolved);

  useEffect(() => {
    if (!tenant) return;
    let cancelled = false;
    axios
      .get(`${API_BASE}/api/v1/public/tenants/by-path/${tenant}`)
      .then((res) => {
        if (cancelled) return;
        const data = res.data?.data ?? res.data;
        setCompanyName(data?.name ?? null);
      })
      .catch(() => {
        // 존재하지 않는 테넌트 path → 로그인 폼을 숨기고 안내.
        if (!cancelled) setInvalidTenant(true);
      })
      .finally(() => {
        if (!cancelled) setBrandingResolved(true);
      });
    return () => {
      cancelled = true;
    };
  }, [tenant]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      // 기본 axios라 인터셉터(camel→snake) 미적용 → snake 키로 직접 전송.
      // path 있으면 그 테넌트, 없으면 시스템(platform) 테넌트로 인증(admin 기본값).
      const res = await axios.post(LOGIN_URL, {
        tenant_path: tenant || undefined,
        tenant_slug: tenant ? undefined : PLATFORM_SLUG,
        username,
        password,
      });
      // ApiResponse<T> 래퍼 → data 언랩 (기본 axios라 수동)
      const data = res.data?.data ?? res.data;
      // 토큰은 httpOnly 쿠키(Set-Cookie)로 받았다(ADR-0045) — 앱은 표시용 사용자 정보만 저장.
      auth.setUser({
        sub: String(data.user.id),
        username: data.user.username,
        email: data.user.email,
        roles: [data.user.role],
      });
      // 새 로그인 = 새 세션 → 이전 교차테넌트 선택(act-as)을 초기화한다. 남아 있으면 axios가
      // X-Act-As-Tenant로 첨부하는데, 그 대상이 stale(삭제·재시드)이면 /me부터 막혀 로그인이
      // 실패한다(ADR-0037 §F 회귀 방지). act-as는 로그인 후 테넌트 스위처로 다시 고른다.
      useTenantStore.getState().setActAsTenant(null);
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
      // redirect 파라미터가 있으면 그 경로로, 없으면 현재 테넌트 홈(`/t/<tenant>/` 또는 플랫폼 `/`)으로.
      const base = tenantBaseFromPathname(pathname ?? '');
      const returnTo = searchParams.get('redirect') || `${base}/`;
      router.replace(returnTo);
    } catch (err) {
      logger.error({ err }, '로그인 실패');
      setError('아이디 또는 비밀번호가 올바르지 않습니다.');
      setLoading(false);
    }
  }

  if (invalidTenant) {
    return (
      <div className='w-full max-w-sm space-y-3 rounded-lg border bg-card p-8 text-center shadow-sm'>
        <h1 className='text-xl font-semibold'>유효하지 않은 주소</h1>
        <p className='text-sm text-muted-foreground'>
          이 접속 주소에 해당하는 회사(테넌트)를 찾을 수 없습니다. 주소를
          확인해주세요.
        </p>
      </div>
    );
  }

  if (checking) return null;

  return (
    <form
      onSubmit={onSubmit}
      className='w-full max-w-sm space-y-6 rounded-lg border bg-card p-8 shadow-sm'
    >
      <div className='space-y-1 text-center'>
        <h1 className='text-xl font-semibold'>로그인</h1>
        <p className='text-sm text-muted-foreground'>
          {companyName
            ? `${companyName} 계정으로 로그인하세요.`
            : '플랫폼 관리자 계정으로 로그인하세요.'}
        </p>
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
  );
}

export default function LoginPage() {
  return (
    <div className='flex min-h-svh items-center justify-center p-4'>
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
