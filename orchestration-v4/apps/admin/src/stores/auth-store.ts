import { create } from 'zustand';
import { removeCookie } from '@/lib/cookies';

// 인증(ADR-0009·0045): 백엔드가 ID/PW 검증 후 JWT를 **httpOnly 쿠키**로 발급한다. 토큰은 JS가 읽지
// 못한다(XSS 탈취 차단) — 실제 인증은 브라우저가 자동 전송하는 쿠키로, 앱은 표시용 user만 보관한다.
// setSession/idToken/decodeClaims는 OIDC(ADR-0003) 보존 경로 호환용(자체 로그인은 setUser 사용).
const ACCESS_TOKEN = 'access_token';
const ID_TOKEN = 'id_token';

export interface AuthUser {
  sub: string;
  email?: string;
  username?: string;
  roles: string[];
  exp?: number;
}

interface AuthState {
  auth: {
    user: AuthUser | null;
    idToken: string;
    setSession: (accessToken: string, idToken?: string) => void;
    setUser: (user: AuthUser | null) => void;
    reset: () => void;
  };
}

/** JWT payload 디코드(검증 아님 — 표시용). OIDC 보존 경로에서만 사용. */
function decodeClaims(token: string): AuthUser | null {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    const rawRoles = payload.roles ?? payload.realm_access?.roles ?? [];
    return {
      sub: payload.sub,
      email: payload.email,
      username: payload.preferred_username ?? payload.name,
      roles: Array.isArray(rawRoles) ? rawRoles : [rawRoles].filter(Boolean),
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

// 레거시 정리 — 과거 JS 쿠키 잔재 제거(httpOnly 전환, best-effort 1회).
if (typeof document !== 'undefined') {
  removeCookie(ACCESS_TOKEN);
  removeCookie(ID_TOKEN);
}

export const useAuthStore = create<AuthState>()((set) => ({
  auth: {
    user: null,
    idToken: '',
    // OIDC 보존 경로 전용(자체 로그인은 setUser). 쿠키는 쓰지 않는다.
    setSession: (accessToken, idToken) =>
      set((s) => ({
        auth: {
          ...s.auth,
          user: decodeClaims(accessToken),
          idToken: idToken ?? s.auth.idToken,
        },
      })),
    setUser: (user) => set((s) => ({ auth: { ...s.auth, user } })),
    reset: () =>
      set((s) => {
        if (typeof document !== 'undefined') {
          removeCookie(ACCESS_TOKEN);
          removeCookie(ID_TOKEN);
        }
        return { auth: { ...s.auth, user: null, idToken: '' } };
      }),
  },
}));
