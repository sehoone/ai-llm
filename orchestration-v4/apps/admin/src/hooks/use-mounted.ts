import * as React from 'react';

// SSR/CSR hydration 불일치 회피용 마운트 플래그 — 첫 클라이언트 페인트 이후에만 true.
// 쿠키·로컬스토리지 등 클라이언트 전용 상태를 서버 렌더와 어긋나지 않게 늦춰 쓰는 데 사용한다.
// set-state-in-effect 규칙은 이 관용구 한 곳에서만 예외 처리한다(나머지 코드에선 금지 유지).
export function useMounted(): boolean {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 마운트 1회 신호(의도적)
    setMounted(true);
  }, []);
  return mounted;
}
