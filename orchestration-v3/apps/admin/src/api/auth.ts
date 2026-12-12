// 현행 인증은 자체 ID/PW (ADR-0009) — 로그인은 app/login/page.tsx의 폼이 POST /api/v1/auth/login을
// 직접 호출하고, 토큰은 stores/auth-store에 보관한다(이 파일을 거치지 않음).
// 아래 OIDC 리다이렉트 헬퍼는 ADR-0003(IdP 위임) 잔재로 "보존·미사용" — IdP 복귀 시 재활성.
export { beginLogin, completeLogin, buildLogoutUrl } from '@/lib/oidc';
export type { TokenResult } from '@/lib/oidc';
