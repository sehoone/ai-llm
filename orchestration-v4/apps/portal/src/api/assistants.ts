import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// assistant 도메인 (ADR-0033). "일반 대화" = admin 저작 어시스턴트 카탈로그(한정 이용).
// 포털 사용자는 카탈로그를 조회하고 선택한 어시스턴트로 대화를 시작한다(세션 생성은 chatApi).
// 프롬프트 본문·내부 구성은 비노출 — 카드 표기용 요약만 내려온다.
const BASE = 'v1/assistants';

export type AssistantCatalogItem = Camel<Schemas['AssistantCatalogItem']>;

export const assistantsApi = {
  catalog: async (): Promise<AssistantCatalogItem[]> =>
    (await api.get<AssistantCatalogItem[]>(`${BASE}/catalog`)).data,
};
