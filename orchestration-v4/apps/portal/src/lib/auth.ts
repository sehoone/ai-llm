// 인증 토큰 헬퍼 (ADR-0009) — 서명 검증이 아니라 UI 게이트용. 최종 판정은 api 401.

/**
 * JWT exp 클레임이 지났는가 — 서버 컴포넌트 전용(Buffer 디코드).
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
