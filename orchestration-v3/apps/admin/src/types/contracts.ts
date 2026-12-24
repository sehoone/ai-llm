import type { components } from './api-schema';

/** 백엔드 OpenAPI 생성 스키마(snake_case, 단일 진실원 — ADR-0003). */
export type Schemas = components['schemas'];

/** snake_case 문자열 → camelCase (타입 레벨). */
type CamelCaseKey<S extends string> = S extends `${infer H}_${infer T}`
  ? `${H}${Capitalize<CamelCaseKey<T>>}`
  : S;

/**
 * 생성 스키마(snake) → 프론트 camelCase 타입(deep). axios 경계에서 런타임 변환(`keysToCamel`)과 짝.
 * 자유형 dict(`{ [key: string]: X }`)는 인덱스 시그니처라 키가 그대로 보존된다(값 변환 안 함).
 */
export type Camel<T> = T extends readonly (infer U)[]
  ? Camel<U>[]
  : T extends object
    ? { [K in keyof T as CamelCaseKey<K & string>]: Camel<T[K]> }
    : T;
