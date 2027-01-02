import axios from 'axios';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/auth-store';
import { tenantBaseFromPathname } from '@/lib/tenant-path';
import { keysToCamel, keysToSnake } from '@/lib/case';

// 단일 백엔드(ADR-0003) — 모든 호출은 /api 로. next.config rewrite가 API_URL로 프록시.
const api = axios.create({
  baseURL: `${process.env.NEXT_PUBLIC_API_URL || ''}/api/`,
  headers: { 'Content-Type': 'application/json' },
});

let redirecting = false;

/** 토큰 만료/무효 → 로그인 페이지로 이동. refresh 자작 없음 — 재로그인.
 *  401 인터셉터와 클라이언트 만료 워처(TokenExpiryGuard)가 함께 호출한다(redirecting 가드로 1회). */
export function reauthenticate() {
  if (redirecting || typeof window === 'undefined') return;
  redirecting = true;
  useAuthStore.getState().auth.reset();
  toast.error('인증이 만료되었습니다. 다시 로그인하세요.');
  // 현재 경로에 `/t/<tenant>` 프리픽스가 있으면 같은 테넌트 로그인으로 복귀(URL이 테넌트 원천, ADR-0037 §A3).
  const base = tenantBaseFromPathname(window.location.pathname);
  const redirect = encodeURIComponent(
    window.location.pathname + window.location.search
  );
  window.location.href = `${base}/login?redirect=${redirect}`;
}

// 요청: access token을 Bearer로 첨부 + 바디 camelCase→snake_case (FormData는 제외)
api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().auth.accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  if (config.data && !(config.data instanceof FormData)) {
    config.data = keysToSnake(config.data);
  }
  return config;
});

// 응답: ApiResponse<T> 래퍼 unwrap → snake_case→camelCase 변환(Blob 등 비객체는 보존), 401 → 재로그인
api.interceptors.response.use(
  (response) => {
    if (
      response.data &&
      typeof response.data.success === 'boolean' &&
      'data' in response.data
    ) {
      response.data = response.data.data;
    }
    response.data = keysToCamel(response.data);
    return response;
  },
  (error) => {
    if (error.response?.status === 401) reauthenticate();
    return Promise.reject(error);
  }
);

export default api;
