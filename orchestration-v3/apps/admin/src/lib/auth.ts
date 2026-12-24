// admin 접근 역할 — 단일 소스 (ADR-0035). 역할 정책이 바뀌면 이 상수/헬퍼만 고친다.
// (백엔드 권위는 require_admin == SYSADMIN. 여기는 UI 게이트·UX.)
export const ADMIN_ROLE = 'SYSADMIN';

/** 단일 역할 문자열이 admin인가 (로그인 응답 user.role 검사용). */
export function isAdminRole(role?: string | null): boolean {
  return role === ADMIN_ROLE;
}

/** JWT roles 클레임에 admin 역할이 있는가 — 서명 검증 아님(UI 게이트). 서버 컴포넌트 전용. */
export function tokenHasAdminRole(token: string): boolean {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64').toString('utf8')
    );
    const raw = payload.roles ?? [];
    const roles: string[] = Array.isArray(raw) ? raw : [raw].filter(Boolean);
    return roles.includes(ADMIN_ROLE);
  } catch {
    return false;
  }
}
