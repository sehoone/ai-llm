import api from './axios';
import { postStream } from '@/lib/sse';

// 커스텀 GPT 도메인 — 사용자 정의 GPT. 채팅은 단순 Q/A(도구·HITL 없음), V2 SSE `data:{content,done}`.
const BASE = 'v1/gpts';

export interface CustomGpt {
  id: string;
  user_id: number;
  name: string;
  description: string | null;
  instructions: string;
  rag_key: string;
  is_public: boolean;
  model: string;
}

export interface GptSession {
  session_id: string;
  name: string;
  custom_gpt_id: string;
}

export interface GptMessage {
  role: string; // 'user' | 'assistant'
  content: string;
}

export const gptsApi = {
  list: async (): Promise<CustomGpt[]> => (await api.get<CustomGpt[]>(BASE)).data,
  get: async (id: string): Promise<CustomGpt> => (await api.get<CustomGpt>(`${BASE}/${id}`)).data,
  create: async (body: {
    name: string;
    description?: string;
    instructions: string;
  }): Promise<CustomGpt> => (await api.post<CustomGpt>(BASE, body)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
  createSession: async (id: string): Promise<GptSession> =>
    (await api.post<GptSession>(`${BASE}/${id}/sessions`, {})).data,
  getMessages: async (id: string, sessionId: string): Promise<GptMessage[]> =>
    (await api.get<{ messages: GptMessage[] }>(`${BASE}/${id}/messages`, {
      params: { session_id: sessionId },
    })).data.messages,
};

export interface GptStreamCallbacks {
  onContent: (text: string) => void;
  onTitle?: (title: string) => void;
  onError?: (detail: string) => void;
  onDone?: () => void;
}

/** GPT 채팅 스트리밍(SSE V2: `data:{content,done,type?,title?}`). 전송은 공용 postStream. */
export async function streamGptChat(
  gptId: string,
  body: { session_id: string; messages: GptMessage[]; llm_resource_id?: number },
  cb: GptStreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  await postStream(
    `${BASE}/${gptId}/chat/stream`,
    body,
    (_event, data) => {
      const d = (data ?? {}) as Record<string, unknown>;
      if (d.type === 'title') {
        cb.onTitle?.(String(d.title ?? ''));
        return;
      }
      if (d.content) cb.onContent(String(d.content));
      if (d.done) cb.onDone?.();
    },
    {
      signal,
      onUnauthorized: () => cb.onError?.('인증이 만료되었습니다. 다시 로그인하세요.'),
      onHttpError: () => cb.onError?.('메시지 전송에 실패했습니다.'),
      onNetworkError: () => cb.onError?.('네트워크 오류가 발생했습니다.'),
    }
  );
}
