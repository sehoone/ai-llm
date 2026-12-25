// snake_case(백엔드) ↔ camelCase(프론트) 키 변환 — DTO 경계 전용(axios 인터셉터에서 호출).
// 단일 소스는 생성 스키마(snake). 프론트는 camel을 쓰고, 변환은 여기 한 곳에 모은다.
//
// 자유형 dict(사용자 임의 키를 담는 값)는 키를 변환하지 않고 값을 그대로 보존한다 —
// 예: workflow input_data/output_data, artifact data, minutes content, plugin config,
//     tool_calls/args, speaker mapping. 이들 키의 "값"은 DTO가 아니라 사용자 데이터이므로
//     재귀 변환하면 손상된다. OPAQUE_KEYS에 해당하는 키는 값을 opaque로 둔다.
// 주의: 'content'는 제외 — meetings MinutesResponse.content는 구조화 객체(변환 필요)이고
// artifact/chat의 content는 문자열이라 애초에 변환 대상이 아니다.
const OPAQUE_KEYS = new Set([
  'data',
  'mapping',
  'config',
  'args',
  'metadata',
  'input_data',
  'output_data',
  'inputData',
  'outputData',
  'tool_calls',
  'toolCalls',
]);

const toCamel = (s: string): string =>
  s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const toSnake = (s: string): string =>
  s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

function convertKeys(value: unknown, keyFn: (k: string) => string): unknown {
  if (Array.isArray(value)) return value.map((v) => convertKeys(v, keyFn));
  // 순수 plain object만 변환 — Blob/File/FormData/Date 등은 그대로 통과.
  if (
    value !== null &&
    typeof value === 'object' &&
    (value.constructor === Object || value.constructor === undefined)
  ) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[keyFn(k)] = OPAQUE_KEYS.has(k) ? v : convertKeys(v, keyFn);
    }
    return out;
  }
  return value;
}

/** 응답(snake) → 프론트(camel). 자유형 dict 값은 보존. */
export const keysToCamel = <T>(v: unknown): T => convertKeys(v, toCamel) as T;

/** 요청 바디(camel) → 백엔드(snake). FormData/Blob은 호출부에서 제외. */
export const keysToSnake = (v: unknown): unknown => convertKeys(v, toSnake);
