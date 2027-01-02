import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';
import type { Share, ShareInput } from '@/api/directory';
import { keysToCamel, keysToSnake } from '@/lib/case';
import { postStream } from '@/lib/sse';

// v4 chat 도메인 (ADR-0008·0011). JSON 엔드포인트는 axios(언랩·Bearer·401), 스트리밍은 fetch.
// 포털 v1은 단순 Q/A 중심 — HITL 승인·첨부·아티팩트는 미지원(관리자 화면에서 처리).
// REST DTO는 생성 스키마 파생. SSE 이벤트 payload는 OpenAPI에 없어 아래에서 수기 정의.
const BASE = 'v1/chat';

export type ChatSession = Camel<Schemas['SessionResponse']>;

/** 전송용 첨부 (base64) — FileAttachment. */
export type FileAttachment = Camel<Schemas['FileAttachment']>;

// AttachmentMeta·ChatMessage는 생성 스키마(id·status required)와 optionality가 달라 수기 유지:
// 낙관적 UI가 업로드 전 첨부(id 없음)·전송 중 메시지(status 미정)를 리터럴로 만들기 때문.
/** 조회용 첨부 메타 (바이트 미포함). id가 있으면 다운로드 가능. */
export interface AttachmentMeta {
  id?: number;
  filename: string;
  contentType: string;
  fileSize: number;
}

export interface ChatMessage {
  id: number;
  role: string; // 'user' | 'assistant' | 'tool'
  content: string;
  status?: string; // 'complete' | 'aborted' (중단된 부분 응답)
  attachments?: AttachmentMeta[] | null;
}

export const chatApi = {
  listSessions: async (): Promise<ChatSession[]> =>
    (await api.get<ChatSession[]>(`${BASE}/sessions`)).data,
  createSession: async (
    title?: string,
    projectId?: string | null,
    assistantId?: string | null
  ): Promise<ChatSession> =>
    (
      await api.post<ChatSession>(`${BASE}/sessions`, {
        title,
        projectId: projectId ?? undefined,
        assistantId: assistantId ?? undefined,
      })
    ).data,
  renameSession: async (id: string, title: string): Promise<ChatSession> =>
    (await api.patch<ChatSession>(`${BASE}/sessions/${id}`, { title })).data,
  deleteSession: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/sessions/${id}`);
  },
  getMessages: async (id: string): Promise<ChatMessage[]> =>
    (await api.get<ChatMessage[]>(`${BASE}/sessions/${id}/messages`)).data,

  /** 진행 중 생성 중단(ADR-0044) — 연결 끊김만으론 안 멈추므로 명시 호출. idempotent. */
  cancel: async (id: string): Promise<void> => {
    await api.post(`${BASE}/sessions/${id}/cancel`);
  },

  // 개인 공유 (ADR-0037 §C3) — 대화는 view 공유(읽기)
  listSharedSessions: async (): Promise<ChatSession[]> =>
    (await api.get<ChatSession[]>(`${BASE}/sessions/shared`)).data,
  listShares: async (id: string): Promise<Share[]> =>
    (await api.get<Share[]>(`${BASE}/sessions/${id}/shares`)).data,
  setShares: async (id: string, grants: ShareInput[]): Promise<Share[]> =>
    (await api.put<Share[]>(`${BASE}/sessions/${id}/shares`, { grants })).data,

  /** 현재 사용자의 장기 메모리 전체 삭제. */
  deleteMemory: async (): Promise<void> => {
    await api.delete(`${BASE}/memory`);
  },

  /** 첨부 다운로드 — 소유자/관리자만. axios가 Bearer 첨부, blob으로 받아 저장. */
  downloadAttachment: async (id: number, filename: string): Promise<void> => {
    const res = await api.get(`${BASE}/attachments/${id}`, {
      responseType: 'blob',
    });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

// HITL 승인
export interface ApprovalRequest {
  toolCallId: string;
  name: string;
  args: Record<string, unknown>; // 자유형 — case 변환 opaque
  tier: string;
  reason?: string | null;
}
export interface ApprovalRequiredData {
  groupKey: string;
  requests: ApprovalRequest[];
}
export interface ApprovalDecision {
  toolCallId: string;
  approved: boolean;
  args?: Record<string, unknown>;
}

// 되묻기
export interface ClarifyOption {
  value: string;
  label: string;
}
export interface ClarificationRequiredData {
  toolCallId: string;
  question: string;
  options?: ClarifyOption[] | null;
  allowFreeText: boolean;
}
export interface ClarifyAnswer {
  text?: string;
  value?: string;
}

export interface StreamCallbacks {
  onDelta: (text: string) => void;
  onTitle?: (title: string) => void;
  onApprovalRequired?: (data: ApprovalRequiredData) => void;
  onClarificationRequired?: (data: ClarificationRequiredData) => void;
  onError?: (detail: string) => void;
  onAborted?: () => void;
  onDone?: () => void;
  // 아티팩트 스트리밍
  onArtifactStart?: (identifier: string, type: string, title: string) => void;
  onArtifactDelta?: (identifier: string, delta: string) => void;
  onArtifactEnd?: (identifier: string, version?: number) => void;
}

/** SSE 이벤트 → 콜백 매핑(POST 전송·GET 재접속 공용). axios 밖이라 snake→camel 직접 변환. */
function sseHandler(cb: StreamCallbacks) {
  return (event: string, data: unknown) => {
    const d = keysToCamel<Record<string, unknown>>(
      (data as Record<string, unknown>) ?? {}
    );
    switch (event) {
      case 'content':
        cb.onDelta(String(d.delta ?? ''));
        break;
      case 'title':
        cb.onTitle?.(String(d.title ?? ''));
        break;
      case 'approval_required':
        cb.onApprovalRequired?.({
          groupKey: String(d.groupKey ?? ''),
          requests: Array.isArray(d.requests)
            ? (d.requests as ApprovalRequest[])
            : [],
        });
        break;
      case 'clarification_required':
        cb.onClarificationRequired?.({
          toolCallId: String(d.toolCallId ?? ''),
          question: String(d.question ?? ''),
          options: Array.isArray(d.options)
            ? (d.options as ClarifyOption[])
            : null,
          allowFreeText: d.allowFreeText !== false,
        });
        break;
      case 'error':
        cb.onError?.(String(d.detail ?? '오류가 발생했습니다.'));
        break;
      case 'done':
        cb.onDone?.();
        break;
      case 'artifact_start':
        cb.onArtifactStart?.(
          String(d.identifier ?? ''),
          String(d.artifactType ?? 'text/markdown'),
          String(d.title ?? '')
        );
        break;
      case 'artifact_delta':
        cb.onArtifactDelta?.(String(d.identifier ?? ''), String(d.delta ?? ''));
        break;
      case 'artifact_end':
        cb.onArtifactEnd?.(
          String(d.identifier ?? ''),
          typeof d.version === 'number' ? d.version : undefined
        );
        break;
      default:
        break;
    }
  };
}

/** SSE 횡단 처리 옵션(인증·에러·중단) — 전송·재접속 공용. */
function streamOpts(cb: StreamCallbacks, signal?: AbortSignal) {
  return {
    signal,
    onUnauthorized: () =>
      cb.onError?.('인증이 만료되었습니다. 다시 로그인하세요.'),
    onHttpError: () => cb.onError?.('요청에 실패했습니다.'),
    onNetworkError: () => cb.onError?.('네트워크 오류가 발생했습니다.'),
    onAbort: () => cb.onAborted?.(),
  };
}

/** 공통 SSE 구동(POST) — 전송은 postStream, 이벤트 매핑은 sseHandler. */
async function runStream(
  path: string,
  body: unknown,
  cb: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  await postStream(path, body, sseHandler(cb), streamOpts(cb, signal));
}


/** 메시지 전송 + 토큰 스트리밍(SSE). files는 base64 멀티모달 첨부. */
export async function streamMessage(
  sessionId: string,
  content: string,
  cb: StreamCallbacks,
  signal?: AbortSignal,
  files?: FileAttachment[],
  llmResourceId?: number | null,
  ragGroupId?: string | null,
  skillIds?: string[]
): Promise<void> {
  // SSE는 fetch(postStream) — axios 요청 인터셉터를 안 타므로 여기서 camel→snake 변환.
  const body: Record<string, unknown> = { content };
  if (files && files.length) body.files = files;
  if (llmResourceId != null) body.llmResourceId = llmResourceId;
  if (ragGroupId) body.ragGroupId = ragGroupId;
  if (skillIds && skillIds.length) body.skillIds = skillIds;
  await runStream(
    `${BASE}/sessions/${sessionId}/messages`,
    keysToSnake(body),
    cb,
    signal
  );
}

/** 마지막 답변 재생성(SSE) — 직전 assistant 턴 교체. */
export async function regenerate(
  sessionId: string,
  cb: StreamCallbacks,
  signal?: AbortSignal,
  llmResourceId?: number
): Promise<void> {
  await runStream(
    `${BASE}/sessions/${sessionId}/regenerate`,
    keysToSnake({ llmResourceId }),
    cb,
    signal
  );
}

/** 승인/거부 결정 제출 → 그래프 재개 스트리밍(SSE). */
export async function submitApprovals(
  sessionId: string,
  groupKey: string,
  decisions: ApprovalDecision[],
  cb: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  await runStream(
    `${BASE}/sessions/${sessionId}/approvals`,
    keysToSnake({ groupKey, decisions }),
    cb,
    signal
  );
}

/** 되묻기(ask_user) 응답 제출 → 그래프 재개 스트리밍(SSE). */
export async function submitClarify(
  sessionId: string,
  toolCallId: string,
  answer: ClarifyAnswer,
  cb: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  await runStream(
    `${BASE}/sessions/${sessionId}/clarify`,
    keysToSnake({ toolCallId, answer }),
    cb,
    signal
  );
}
