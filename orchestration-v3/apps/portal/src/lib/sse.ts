// fetch 응답 본문(ReadableStream)에서 event-SSE 프레임을 파싱한다(ADR-0011).
// 프레임 구분은 빈 줄(\n\n), 각 프레임은 `event:`/`data:` 라인으로 구성. data는 JSON 우선 파싱.
import { useAuthStore } from '@/stores/auth-store';

type OnEvent = (event: string, data: unknown) => void;

export interface StreamOptions {
  signal?: AbortSignal;
  onUnauthorized?: () => void; // HTTP 401
  onHttpError?: () => void; // !res.ok 또는 본문 없음
  onNetworkError?: () => void; // fetch 실패(네트워크)
  onAbort?: () => void; // AbortSignal로 중단됨
}

/**
 * 공용 SSE 전송 — fetch는 axios 인터셉터를 안 타므로 Bearer를 직접 첨부.
 * 토큰·baseURL·상태코드·중단 처리 같은 횡단 관심사를 여기에 모으고,
 * 도메인별 이벤트 매핑은 onEvent 콜백으로 위임한다.
 */
export async function postStream(
  path: string,
  body: unknown,
  onEvent: OnEvent,
  opts: StreamOptions = {}
): Promise<void> {
  const token = useAuthStore.getState().auth.accessToken;
  const base = process.env.NEXT_PUBLIC_API_URL || '';
  try {
    const res = await fetch(`${base}/api/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
    if (res.status === 401) {
      opts.onUnauthorized?.();
      return;
    }
    if (!res.ok || !res.body) {
      opts.onHttpError?.();
      return;
    }
    await readSSE(res, onEvent);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      opts.onAbort?.();
      return;
    }
    opts.onNetworkError?.();
  }
}

export async function readSSE(
  response: Response,
  onEvent: OnEvent
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      dispatchFrame(frame, onEvent);
    }
  }
  if (buffer.trim()) dispatchFrame(buffer, onEvent);
}

function dispatchFrame(frame: string, onEvent: OnEvent): void {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:'))
      dataLines.push(line.slice(5).replace(/^ /, ''));
  }
  if (dataLines.length === 0) return;
  const raw = dataLines.join('\n');
  let data: unknown = raw;
  try {
    data = JSON.parse(raw);
  } catch {
    /* data를 문자열 그대로 둔다 */
  }
  onEvent(event, data);
}
