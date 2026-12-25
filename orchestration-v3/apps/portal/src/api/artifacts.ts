import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// artifact 도메인 (ADR-0013). 스트리밍 산출물 + 버전 + 공개 링크.
const BASE = 'v1/artifacts';

export type ArtifactSummary = Camel<Schemas['ArtifactSummary']>;
export type ArtifactDetail = Camel<Schemas['ArtifactDetail']>;
export type ArtifactVersionItem = Camel<Schemas['ArtifactVersionResponse']>;
export type PublicArtifact = Camel<Schemas['PublicArtifactResponse']>;

export const artifactApi = {
  // 사용자가 직접 만드는 standalone 아티팩트(세션 없음). 백엔드가 v1로 저장.
  create: async (body: {
    title: string;
    artifactType: string;
    content: string;
  }): Promise<ArtifactDetail> =>
    (await api.post<ArtifactDetail>(BASE, body)).data,
  listBySession: async (sessionId: number): Promise<ArtifactSummary[]> =>
    (
      await api.get<{ items: ArtifactSummary[] }>(BASE, {
        params: { session_id: sessionId },
      })
    ).data.items,
  // session_id 없이 호출 → 내 전체 아티팩트(최신순). 백엔드 list_user_artifacts.
  listAll: async (): Promise<ArtifactSummary[]> =>
    (await api.get<{ items: ArtifactSummary[] }>(BASE)).data.items,
  get: async (id: string): Promise<ArtifactDetail> =>
    (await api.get<ArtifactDetail>(`${BASE}/${id}`)).data,
  // 버전 히스토리(최신순).
  getVersions: async (id: string): Promise<ArtifactVersionItem[]> =>
    (await api.get<{ items: ArtifactVersionItem[] }>(`${BASE}/${id}/versions`))
      .data.items,
  getVersion: async (
    id: string,
    version: number
  ): Promise<ArtifactVersionItem> =>
    (await api.get<ArtifactVersionItem>(`${BASE}/${id}/versions/${version}`))
      .data,
  // image/* 아티팩트(샌드박스 플롯 등 — ADR-0037)의 원본 바이트. <img>는 Bearer를 못 실으므로
  // axios(blob)로 받아 object URL을 돌려준다(downloadAttachment와 동일 패턴). 호출부가 revoke 책임.
  getRawUrl: async (id: string, version: number): Promise<string> => {
    const res = await api.get(`${BASE}/${id}/versions/${version}/raw`, {
      responseType: 'blob',
    });
    return URL.createObjectURL(res.data as Blob);
  },
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
  publish: async (id: string): Promise<string> =>
    (await api.post<{ public_token: string }>(`${BASE}/${id}/publish`)).data
      .public_token,
  // 인터랙티브 아티팩트 데이터(소유자). 샌드박스가 host 브리지로 호출.
  getData: async (id: string): Promise<Record<string, unknown>> =>
    (await api.get<{ data: Record<string, unknown> }>(`${BASE}/${id}/data`))
      .data.data,
  setData: async (id: string, data: Record<string, unknown>): Promise<void> => {
    await api.put(`${BASE}/${id}/data`, { data });
  },
  getPublic: async (token: string): Promise<PublicArtifact> =>
    (await api.get<PublicArtifact>(`v1/public/artifacts/${token}`)).data,
  // 공개 image/* 아티팩트(ADR-0037)의 raw URL. 미인증이라 <img src>로 직접 쓸 수 있다(axios baseURL과 정렬).
  publicRawUrl: (token: string): string =>
    `${process.env.NEXT_PUBLIC_API_URL || ''}/api/v1/public/artifacts/${token}/raw`,
};
