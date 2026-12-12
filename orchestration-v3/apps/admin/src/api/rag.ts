import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// RAG 도메인 (ADR-0012) — 그룹·키·문서. 응답은 생성 스키마 파생 + axios 경계 camelCase 변환.
export type RagGroup = Camel<Schemas['GroupResponse']>;
export type RagKey = Camel<Schemas['KeyResponse']>;
export type DocumentResponse = Camel<Schemas['DocumentResponse']>;
export type DocumentDetailResponse = DocumentResponse & { content: string };

export interface CreateGroupData {
  name: string;
  description?: string;
  color?: string;
}

export interface UpdateGroupData {
  name?: string;
  description?: string;
  color?: string;
}

export interface CreateKeyData {
  ragKey: string;
  ragGroup: string;
  description?: string;
  ragType?: string;
}

export interface UpdateKeyData {
  ragGroup?: string;
  description?: string;
  ragType?: string;
}

// 업로드 파라미터는 프론트 camelCase. multipart append 시 백엔드 snake 키로 매핑(FormData는 경계 변환 제외).
export interface DocumentUploadParams {
  file: File;
  ragKey: string;
  ragGroup: string;
  ragType: 'user_isolated' | 'chatbot_shared' | 'natural_search';
  tags?: string;
}

const BASE = 'v1/rag';

export const ragApi = {
  // ── Groups ──────────────────────────────────────────────────────────────
  listGroups: async (): Promise<RagGroup[]> =>
    (await api.get<RagGroup[]>(`${BASE}/groups`)).data,

  createGroup: async (data: CreateGroupData): Promise<RagGroup> =>
    (await api.post<RagGroup>(`${BASE}/groups`, data)).data,

  updateGroup: async (id: string, data: UpdateGroupData): Promise<RagGroup> =>
    (await api.put<RagGroup>(`${BASE}/groups/${id}`, data)).data,

  deleteGroup: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/groups/${id}`);
  },

  listGroupKeys: async (groupId: string): Promise<RagKey[]> =>
    (await api.get<RagKey[]>(`${BASE}/groups/${groupId}/keys`)).data,

  // ── Keys ────────────────────────────────────────────────────────────────
  listKeys: async (ragGroup?: string): Promise<RagKey[]> => {
    const params = ragGroup ? `?rag_group=${encodeURIComponent(ragGroup)}` : '';
    return (await api.get<RagKey[]>(`${BASE}/keys${params}`)).data;
  },

  createKey: async (data: CreateKeyData): Promise<RagKey> =>
    (await api.post<RagKey>(`${BASE}/keys`, data)).data,

  updateKey: async (id: string, data: UpdateKeyData): Promise<RagKey> =>
    (await api.put<RagKey>(`${BASE}/keys/${id}`, data)).data,

  deleteKey: async (id: string, deleteDocs = false): Promise<void> => {
    await api.delete(`${BASE}/keys/${id}?delete_docs=${deleteDocs}`);
  },

  // ── Documents ───────────────────────────────────────────────────────────
  uploadDocument: async (params: DocumentUploadParams) => {
    const formData = new FormData();
    formData.append('file', params.file);
    formData.append('rag_key', params.ragKey);
    formData.append('rag_group', params.ragGroup);
    formData.append('rag_type', params.ragType);
    if (params.tags) formData.append('tags', params.tags);

    const response = await api.post<DocumentResponse>(
      `${BASE}/upload`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return response.data;
  },

  getDocuments: async (ragKey?: string, ragType?: string) => {
    const params = new URLSearchParams();
    if (ragKey) params.append('rag_key', ragKey);
    if (ragType) params.append('rag_type', ragType);
    const response = await api.get<DocumentResponse[]>(
      `${BASE}/documents?${params.toString()}`
    );
    return response.data;
  },

  getDocument: async (id: number) => {
    const response = await api.get<DocumentDetailResponse>(
      `${BASE}/documents/${id}`
    );
    return response.data;
  },

  deleteDocument: async (id: number) => {
    await api.delete(`${BASE}/documents/${id}`);
  },
};
