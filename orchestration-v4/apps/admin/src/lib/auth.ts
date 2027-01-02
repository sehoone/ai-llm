// admin 접근 역할 — 단일 소스 (ADR-0035·0037). 역할 정책이 바뀌면 이 상수/헬퍼만 고친다.
// (백엔드 권위는 capability require_permission. 여기는 UI 게이트·UX. 세밀 접근은 메뉴 capability가 결정.)
export const ADMIN_ROLES = ['SYSADMIN', 'PLATFORM_ADMIN'] as const;
export const ADMIN_ROLE = 'SYSADMIN';

/** 단일 역할 문자열이 admin 계열인가 (로그인 응답 user.role 검사용). */
export function isAdminRole(role?: string | null): boolean {
  return !!role && (ADMIN_ROLES as readonly string[]).includes(role);
}

/** JWT roles 클레임에 admin 역할이 있는가 — 서명 검증 아님(UI 게이트). 서버 컴포넌트 전용. */
export function tokenHasAdminRole(token: string): boolean {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64').toString('utf8')
    );
    const raw = payload.roles ?? [];
    const roles: string[] = Array.isArray(raw) ? raw : [raw].filter(Boolean);
    return roles.some((r) => (ADMIN_ROLES as readonly string[]).includes(r));
  } catch {
    return false;
  }
}

/**
 * JWT exp 클레임이 지났는가 — 서명 검증 아님(UI 게이트). 서버 컴포넌트 전용.
 * exp를 읽을 수 없으면 false(만료로 단정하지 않음 — 최종 판정은 api 401).
 */
export function isTokenExpired(token: string): boolean {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64').toString('utf8')
    );
    if (typeof payload.exp !== 'number') return false;
    return Date.now() >= payload.exp * 1000;
  } catch {
    return false;
  }
}
