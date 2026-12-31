import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// 개인 공유 (ADR-0037 §C) — 공용 타입 + 공유 대상 picker(테넌트 디렉터리).
// 모든 리소스(프로젝트·대화·스킬)가 같은 grant 모델을 재사용한다.
export type Share = Camel<Schemas['GrantResponse']>;
export type ShareInput = Camel<Schemas['GrantInput']>;
export type DirectoryUser = Camel<Schemas['DirectoryUser']>;
export type DirectoryOrganization = Camel<Schemas['DirectoryOrganization']>;

export const directoryApi = {
  // 현재 테넌트의 공유 대상 후보(교차 테넌트 불가 — 백엔드가 스코프).
  users: async (): Promise<DirectoryUser[]> =>
    (await api.get<DirectoryUser[]>('v1/directory/users')).data,
  organizations: async (): Promise<DirectoryOrganization[]> =>
    (await api.get<DirectoryOrganization[]>('v1/directory/organizations')).data,
};
