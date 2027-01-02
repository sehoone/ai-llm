'use client';

import * as React from 'react';
import { reauthenticate } from '@/api/axios';
import { useAuthStore } from '@/stores/auth-store';

// 토큰 만료 시점에 능동 로그아웃 — 유휴 화면도 exp 순간 로그인으로 보낸다(ADR-0009, 화면 유지 방지).
// 서버 가드(만료 쿠키 차단)·axios 401과 중복돼도 reauthenticate의 redirecting 가드로 1회만 실행.
// setTimeout 최대치(~24.8일)를 넘지 않도록 클램프하고, 복귀(포커스·가시성) 시 재검사해 절전/대기를 보완.
const MAX_TIMEOUT = 2_147_483_647;

export function TokenExpiryGuard() {
  const exp = useAuthStore((s) => s.auth.user?.exp);

  React.useEffect(() => {
    if (!exp) return;
    const expMs = exp * 1000;
    const check = () => {
      if (Date.now() >= expMs) reauthenticate();
    };
    check(); // 마운트 즉시(이미 만료·클록 엣지) 검사
    const delay = Math.min(Math.max(expMs - Date.now(), 0), MAX_TIMEOUT);
    const timer = window.setTimeout(check, delay);
    const onFocus = () => check();
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [exp]);

  return null;
}
