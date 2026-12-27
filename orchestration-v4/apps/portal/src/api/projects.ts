import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// project 도메인 (ADR-0021). 대화·지침·지식을 묶는 작업공간. 대화는 chat 스택 재사용.
const BASE = 'v1/projects';

export type Project = Camel<Schemas['ProjectResponse']>;
export type ProjectSession = Camel<Schemas['ProjectSessionResponse']>;
export type ProjectKnowledge = Camel<Schemas['ProjectKnowledgeItem']>;
// 개인 공유 (ADR-0037 §C) — 소유자가 동료에게 view/edit 공유.
export type ProjectShare = Camel<Schemas['GrantResponse']>;
export type ShareInput = Camel<Schemas['GrantInput']>;

// 프로젝트 스코프 아티팩트 투영 — 전용 명명 스키마가 없어 수기 유지(ArtifactSummary의 부분집합). camelCase.
export interface ProjectArtifact {
  id: string;
  identifier: string;
  title: string;
  artifactType: string;
  currentVersion: number;
  sessionId: number;
}

export const projectsApi = {
  list: async (): Promise<Project[]> => (await api.get<Project[]>(BASE)).data,
  get: async (id: string): Promise<Project> =>
    (await api.get<Project>(`${BASE}/${id}`)).data,
  create: async (body: {
    name: string;
    description?: string;
    instructions?: string;
    icon?: string;
    color?: string;
  }): Promise<Project> => (await api.post<Project>(BASE, body)).data,
  update: async (
    id: string,
    body: Partial<
      Pick<Project, 'name' | 'description' | 'instructions' | 'icon' | 'color'>
    >
  ): Promise<Project> => (await api.put<Project>(`${BASE}/${id}`, body)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },

  // 개인 공유 (ADR-0037 §C3)
  listShared: async (): Promise<Project[]> =>
    (await api.get<Project[]>(`${BASE}/shared`)).data,
  listShares: async (id: string): Promise<ProjectShare[]> =>
    (await api.get<ProjectShare[]>(`${BASE}/${id}/shares`)).data,
  setShares: async (id: string, grants: ShareInput[]): Promise<ProjectShare[]> =>
    (await api.put<ProjectShare[]>(`${BASE}/${id}/shares`, { grants })).data,

  // 소속 대화
  listSessions: async (id: string): Promise<ProjectSession[]> =>
    (await api.get<ProjectSession[]>(`${BASE}/${id}/sessions`)).data,
  createSession: async (id: string, title?: string): Promise<ProjectSession> =>
    (await api.post<ProjectSession>(`${BASE}/${id}/sessions`, { title })).data,

  // 지식 (rag 재사용)
  listKnowledge: async (id: string): Promise<ProjectKnowledge[]> =>
    (await api.get<ProjectKnowledge[]>(`${BASE}/${id}/knowledge`)).data,
  addKnowledge: async (
    id: string,
    filename: string,
    content: string
  ): Promise<ProjectKnowledge> =>
    (
      await api.post<ProjectKnowledge>(`${BASE}/${id}/knowledge`, {
        filename,
        content,
      })
    ).data,
  deleteKnowledge: async (id: string, docId: number): Promise<void> => {
    await api.delete(`${BASE}/${id}/knowledge/${docId}`);
  },

  // 기본 활성 스킬 — 이 프로젝트 대화에 자동 적용될 스킬 id. 순서=합성 우선순위.
  listSkills: async (id: string): Promise<string[]> =>
    (await api.get<string[]>(`${BASE}/${id}/skills`)).data,
  setSkills: async (id: string, skillIds: string[]): Promise<string[]> =>
    (await api.put<string[]>(`${BASE}/${id}/skills`, { skill_ids: skillIds }))
      .data,

  // 산출물 집계
  listArtifacts: async (id: string): Promise<ProjectArtifact[]> =>
    (await api.get<ProjectArtifact[]>(`${BASE}/${id}/artifacts`)).data,
};
