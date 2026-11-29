import api from '@/api/axios'
import type { Camel, Schemas } from '@/types/contracts'

// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003) — 수기 toCamel 불필요.
export type ApiKey = Camel<Schemas['ApiKeyResponse']>

export interface CreateApiKeyRequest {
  name: string
  expiresAt?: string | null
}

const BASE = 'v1/api-keys'

export const getApiKeys = async (): Promise<ApiKey[]> => (await api.get<ApiKey[]>(BASE)).data

export const createApiKey = async (data: CreateApiKeyRequest): Promise<ApiKey> =>
  (await api.post<ApiKey>(BASE, data)).data

export const revokeApiKey = async (id: number): Promise<void> => {
  await api.delete(`${BASE}/${id}`)
}
