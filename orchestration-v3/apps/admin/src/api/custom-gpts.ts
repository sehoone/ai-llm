/* eslint-disable @typescript-eslint/no-explicit-any */
import api from './axios'
import { postStream } from '@/lib/sse'
import { keysToSnake } from '@/lib/case'
import type { Message, ChatResponse } from '@/types/chat-api'
import type { Camel, Schemas } from '@/types/contracts'

// 응답은 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003).
export type CustomGPT = Camel<Schemas['CustomGptResponse']>
export type GPTSession = Camel<Schemas['GptSessionResponse']>

export interface CreateCustomGPTData {
  name: string
  description?: string
  instructions: string
  isPublic?: boolean
  model?: string
  ragKey?: string
}

export interface UpdateCustomGPTData {
  name?: string
  description?: string
  instructions?: string
  isPublic?: boolean
  model?: string
}

export interface GPTChatRequest {
  sessionId: string
  messages: Message[]
  isDeepThinking?: boolean
  llmResourceId?: number
}

export const customGptApi = {
  // ── CRUD ─────────────────────────────────────────────────────────────────
  create: async (data: CreateCustomGPTData) => (await api.post<CustomGPT>('v1/gpts/', data)).data,
  getAll: async () => (await api.get<CustomGPT[]>('v1/gpts/')).data,
  get: async (id: string) => (await api.get<CustomGPT>(`v1/gpts/${id}`)).data,
  update: async (id: string, data: UpdateCustomGPTData) =>
    (await api.put<CustomGPT>(`v1/gpts/${id}`, data)).data,
  delete: async (id: string) => {
    await api.delete(`v1/gpts/${id}`)
  },

  // ── Session management ────────────────────────────────────────────────────
  createSession: async (gptId: string): Promise<GPTSession> =>
    (await api.post<GPTSession>(`v1/gpts/${gptId}/sessions`)).data,

  getSessions: async (gptId: string): Promise<GPTSession[]> =>
    (await api.get<GPTSession[]>(`v1/gpts/${gptId}/sessions`)).data,

  renameSession: async (gptId: string, sessionId: string, name: string): Promise<GPTSession> =>
    (await api.patch<GPTSession>(`v1/gpts/${gptId}/sessions/${sessionId}/name`, { name })).data,

  deleteSession: async (gptId: string, sessionId: string): Promise<void> => {
    await api.delete(`v1/gpts/${gptId}/sessions/${sessionId}`)
  },

  // ── Messages ──────────────────────────────────────────────────────────────
  getMessages: async (gptId: string, sessionId: string): Promise<Message[]> =>
    (await api.get<ChatResponse>(`v1/gpts/${gptId}/messages`, {
      params: { session_id: sessionId },
    })).data.messages,

  clearMessages: async (gptId: string, sessionId: string): Promise<void> => {
    await api.delete(`v1/gpts/${gptId}/messages`, {
      params: { session_id: sessionId },
    })
  },

  // ── Chat (streaming) ──────────────────────────────────────────────────────
  // 전송은 공용 postStream(fetch, ADR-0011). fetch는 인터셉터 밖이라 바디를 keysToSnake로 직접 변환.
  // 응답 payload(content/done/type/title)는 단어라 추가 변환 불필요.
  streamMessage: async (
    gptId: string,
    sessionId: string,
    messages: Message[],
    onChunk: (content: string, done: boolean, title?: string) => void,
    onError: (error: any) => void,
    isDeepThinking?: boolean,
    llmResourceId?: number
  ) => {
    const body = keysToSnake({
      sessionId,
      messages,
      isDeepThinking,
      llmResourceId: llmResourceId || undefined,
    } satisfies GPTChatRequest)

    await postStream(
      `v1/gpts/${gptId}/chat/stream`,
      body,
      (_event, data) => {
        const d = (data ?? {}) as { content?: string; done?: boolean; type?: string; title?: string }
        if (d.type === 'title' && d.title) onChunk('', false, d.title)
        else onChunk(d.content ?? '', !!d.done)
      },
      {
        onUnauthorized: () => onError(new Error('인증이 만료되었습니다. 다시 로그인하세요.')),
        onHttpError: () => onError(new Error('메시지 전송에 실패했습니다.')),
        onNetworkError: () => onError(new Error('네트워크 오류가 발생했습니다.')),
      }
    )
  },
}
