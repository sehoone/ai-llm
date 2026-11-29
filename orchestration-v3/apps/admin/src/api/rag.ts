import api from './axios'
import type { Camel, Schemas } from '@/types/contracts'

// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003).
export type RagGroupResponse = Camel<Schemas['GroupResponse']>
export type DocumentResponse = Camel<Schemas['DocumentResponse']>
export type DocumentDetailResponse = DocumentResponse & { content: string }

// 업로드 파라미터는 프론트 camelCase. multipart append 시 백엔드 snake 키로 매핑(FormData는 경계 변환 제외).
export interface DocumentUploadParams {
  file: File
  ragKey: string
  ragGroup: string
  ragType: 'user_isolated' | 'chatbot_shared' | 'natural_search'
  tags?: string
}

const BASE = 'v1/rag'

export const ragApi = {
  getRagGroups: async (): Promise<RagGroupResponse[]> =>
    (await api.get<RagGroupResponse[]>(`${BASE}/groups`)).data,

  uploadDocument: async (params: DocumentUploadParams) => {
    const formData = new FormData()
    formData.append('file', params.file)
    formData.append('rag_key', params.ragKey)
    formData.append('rag_group', params.ragGroup)
    formData.append('rag_type', params.ragType)
    if (params.tags) formData.append('tags', params.tags)

    const response = await api.post<DocumentResponse>(`${BASE}/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    return response.data
  },

  getDocuments: async (ragKey?: string, ragType?: string) => {
    const params = new URLSearchParams()
    if (ragKey) params.append('rag_key', ragKey)
    if (ragType) params.append('rag_type', ragType)
    const response = await api.get<DocumentResponse[]>(`${BASE}/documents?${params.toString()}`)
    return response.data
  },

  getDocument: async (id: number) => {
    const response = await api.get<DocumentDetailResponse>(`${BASE}/documents/${id}`)
    return response.data
  },

  deleteDocument: async (id: number) => {
    await api.delete(`${BASE}/documents/${id}`)
  },
}
