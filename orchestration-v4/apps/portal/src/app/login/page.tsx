'use client';

import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import axios from 'axios';
import { useAuthStore } from '@/stores/auth-store';
import { tenantBaseFromPathname, tenantFromPathname } from '@/lib/tenant-path';
import { TenantLink } from '@/components/tenant-nav';

// 백엔드가 ID/PW를 검증하고 HS256 JWT를 발급 (ADR-0009). 전역 401 인터셉터를 피하려고
// 로그인 요청은 기본 axios로 직접 호출한다. (admin 로그인 흐름과 동일)
// 테넌트는 URL path `/t/<tenant>/login`에 상주한다(ADR-0037 §A3 개정, 플랜 C). proxy가 rewrite로
// 실제 라우트(/login)를 서빙하지만 브라우저 경로는 테넌트 path를 유지하므로 usePathname에서 읽는다.
const API_BASE = process.env.NEXT_PUBLIC_API_URL || '';
const LOGIN_URL = `${API_BASE}/api/v1/auth/login`;

function LoginForm() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { auth } = useAuthStore();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 테넌트 식별자 + 브랜딩(회사명). URL path `/t/<tenant>`에서 읽는다(쿠키·쿼리 없음). 미지정=기본.
  const [tenant, setTenant] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState<string | null>(null);
  // 존재하지 않는 테넌트 path로 진입하면 로그인 폼 대신 안내를 띄운다.
  const [invalidTenant, setInvalidTenant] = useState(false);
  // 테넌트 검증 중에는 폼을 그리지 않는다(폼 깜빡임·존재하지 않는 테넌트에 입력 방지).
  // 초기값은 반드시 서버/클라 동일해야 한다(hydration) → 항상 true로 시작하고, 아래 effect가
  // 쿠키·쿼리를 읽어(클라 전용) 테넌트가 없으면 즉시 false, 있으면 브랜딩 조회 후 확정한다.
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const t = tenantFromPathname(pathname ?? '');
    setTenant(t);
    if (!t) {
      setChecking(false);
      return;
    }
    axios
      .get(`${API_BASE}/api/v1/public/tenants/by-path/${t}`)
      .then((res) => {
        const data = res.data?.data ?? res.data;
        setCompanyName(data?.name ?? null);
      })
      .catch(() => {
        // 존재하지 않는 테넌트 path → 로그인 폼을 숨기고 안내.
        setInvalidTenant(true);
      })
      .finally(() => setChecking(false));
  }, [pathname]);

  if (invalidTenant) {
    return (
      <div className='w-full max-w-sm space-y-3 rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm'>
        <h1 className='text-xl font-semibold'>유효하지 않은 주소</h1>
        <p className='text-sm text-slate-500'>
          이 접속 주소에 해당하는 회사(테넌트)를 찾을 수 없습니다. 주소를
          확인해주세요.
        </p>
      </div>
    );
  }

  if (checking) return null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await axios.post(LOGIN_URL, {
        tenant_path: tenant || undefined,
        username,
        password,
      });
      const data = res.data?.data ?? res.data; // ApiResponse<T> 수동 언랩
      auth.setSession(data.access_token);
      // redirect 있으면 그 경로로, 없으면 현재 테넌트 홈(`/t/<tenant>/` 또는 기본 `/`)으로.
      const base = tenantBaseFromPathname(pathname ?? '');
      router.replace(searchParams.get('redirect') || `${base}/`);
    } catch {
      setError('아이디 또는 비밀번호가 올바르지 않습니다.');
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className='w-full max-w-sm space-y-6 rounded-xl border border-slate-200 bg-white p-8 shadow-sm'
    >
      <div className='space-y-1 text-center'>
        <h1 className='text-xl font-semibold'>로그인</h1>
        <p className='text-sm text-slate-500'>
          {companyName
            ? `${companyName} 계정으로 로그인하세요.`
            : '계정 정보로 로그인하세요.'}
        </p>
      </div>

      <div className='space-y-2'>
        <label htmlFor='username' className='text-sm font-medium'>
          아이디
        </label>
        <input
          id='username'
          autoComplete='username'
          autoFocus
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          disabled={loading}
          required
          className='w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500'
        />
      </div>

      <div className='space-y-2'>
        <label htmlFor='password' className='text-sm font-medium'>
          비밀번호
        </label>
        <input
          id='password'
          type='password'
          autoComplete='current-password'
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={loading}
          required
          className='w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-500'
        />
      </div>

      {error && <p className='text-sm text-red-600'>{error}</p>}

      <button
        type='submit'
        disabled={loading}
        className='w-full rounded-md bg-slate-900 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60'
      >
        {loading ? '로그인 중…' : '로그인'}
      </button>

      <p className='text-center text-sm text-slate-500'>
        계정이 없으신가요?{' '}
        <TenantLink
          href='/register'
          className='font-medium text-slate-900 underline'
        >
          회원가입
        </TenantLink>
      </p>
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
