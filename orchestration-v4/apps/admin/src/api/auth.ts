// 현행 인증은 자체 ID/PW (ADR-0009·0045) — 로그인은 app/login/page.tsx의 폼이 POST /api/v1/auth/login을
// 직접 호출하고, 토큰은 백엔드가 httpOnly 쿠키로 발급한다(이 파일을 거치지 않음).
// 아래 OIDC 리다이렉트 헬퍼는 ADR-0003(IdP 위임) 잔재로 "보존·미사용" — IdP 복귀 시 재활성.
// (로그아웃은 서버 /auth/logout가 쿠키 제거 — OIDC buildLogoutUrl은 제거했다.)
export { beginLogin, completeLogin } from '@/lib/oidc';
export type { TokenResult } from '@/lib/oidc';
