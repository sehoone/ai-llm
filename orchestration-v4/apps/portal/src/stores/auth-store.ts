import { create } from 'zustand';
import { removeCookie } from '@/lib/cookies';

// 사용자 포털 인증(ADR-0009·0020·0045): 백엔드가 ID/PW 검증 후 JWT를 **httpOnly 쿠키**로 발급한다.
// 토큰은 JS가 읽지 못한다(XSS 탈취 차단) — 실제 인증은 브라우저가 자동 전송하는 쿠키로 이뤄지고,
// 앱은 표시용 사용자 정보만 보관한다. 사용자 정보는 로그인 응답·/me에서 받아 setUser로 채운다.
const ACCESS_TOKEN = 'access_token';

export interface AuthUser {
  sub: string;
  email?: string;
  username?: string;
  roles: string[];
}

interface AuthState {
  auth: {
    user: AuthUser | null;
    setUser: (user: AuthUser | null) => void;
    reset: () => void;
  };
}

// 레거시 정리 — 과거 JS 쿠키(access_token) 잔재 제거(httpOnly 전환, best-effort 1회).
if (typeof document !== 'undefined') removeCookie(ACCESS_TOKEN);

export const useAuthStore = create<AuthState>()((set) => ({
  auth: {
    user: null,
    setUser: (user) => set((s) => ({ auth: { ...s.auth, user } })),
    reset: () => {
      if (typeof document !== 'undefined') removeCookie(ACCESS_TOKEN);
      return set((s) => ({ auth: { ...s.auth, user: null } }));
    },
  },
}));
