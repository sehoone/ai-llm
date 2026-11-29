import api from './axios'
import type { Camel, Schemas } from '@/types/contracts'

// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003).
export type RagGroup = Camel<Schemas['GroupResponse']>
export type RagKey = Camel<Schemas['KeyResponse']>

export interface CreateGroupData {
  name: string
  description?: string
  color?: string
}

export interface UpdateGroupData {
  name?: string
  description?: string
  color?: string
}

export interface CreateKeyData {
  ragKey: string
  ragGroup: string
  description?: string
  ragType?: string
}

export interface UpdateKeyData {
  ragGroup?: string
  description?: string
  ragType?: string
}

const BASE = 'v1/rag'

export const ragGroupApi = {
  // Groups
  listGroups: async (): Promise<RagGroup[]> => (await api.get<RagGroup[]>(`${BASE}/groups`)).data,

  createGroup: async (data: CreateGroupData): Promise<RagGroup> =>
    (await api.post<RagGroup>(`${BASE}/groups`, data)).data,

  updateGroup: async (id: string, data: UpdateGroupData): Promise<RagGroup> =>
    (await api.put<RagGroup>(`${BASE}/groups/${id}`, data)).data,

  deleteGroup: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/groups/${id}`)
  },

  listGroupKeys: async (groupId: string): Promise<RagKey[]> =>
    (await api.get<RagKey[]>(`${BASE}/groups/${groupId}/keys`)).data,

  // Keys
  listKeys: async (ragGroup?: string): Promise<RagKey[]> => {
    const params = ragGroup ? `?rag_group=${encodeURIComponent(ragGroup)}` : ''
    return (await api.get<RagKey[]>(`${BASE}/keys${params}`)).data
  },

  createKey: async (data: CreateKeyData): Promise<RagKey> =>
    (await api.post<RagKey>(`${BASE}/keys`, data)).data,

  updateKey: async (id: string, data: UpdateKeyData): Promise<RagKey> =>
    (await api.put<RagKey>(`${BASE}/keys/${id}`, data)).data,

  deleteKey: async (id: string, deleteDocs = false): Promise<void> => {
    await api.delete(`${BASE}/keys/${id}?delete_docs=${deleteDocs}`)
  },
}
