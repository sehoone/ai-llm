import { create } from 'zustand';
import type {
  ApprovalRequiredData,
  ChatMessage,
  ChatSession,
  ClarificationRequiredData,
  CodeExecution,
} from '@/api/chat';

export interface PendingApproval extends ApprovalRequiredData {
  sessionId: number;
}

// 되묻기 대기 — ask_user interrupt를 받으면 설정, 응답 제출 시 클리어.
export interface PendingClarification extends ClarificationRequiredData {
  sessionId: number;
}

// 챗 화면 상태(세션 목록·활성 세션·메시지·전송중). 오케스트레이션은 hooks/use-chat.ts.
interface ChatStore {
  sessions: ChatSession[];
  activeId: number | null;
  messages: ChatMessage[];
  messagesLoading: boolean;
  sending: boolean;
  pendingApproval: PendingApproval | null;
  pendingClarification: PendingClarification | null; // 되묻기 대기
  // 현재/직전 assistant 턴의 호스티드 code interpreter 실행(ADR-0036 2단계). 라이브 전용 —
  // 턴 시작 시 비우고 세션 전환 시 리셋. 영속 안 함(새로고침하면 사라짐).
  codeExecutions: CodeExecution[];
  selectedModelId: number | null; // null = 기본 모델
  selectedRagGroup: string | null; // null = RAG 미사용
  selectedSkillIds: string[]; // 활성 스킬(지침 프리셋)
  activeProjectId: string | null; // 새 대화가 소속될 프로젝트
  // 새 "일반 대화"가 묶일 어시스턴트(한정 이용). 설정 시 프롬프트·모델·도구가 강제되고
  // 컴포저가 잠긴다. activeProjectId와 상호 배타. 이름은 배지·헤더 표기용.
  activeAssistantId: string | null;
  activeAssistantName: string | null;

  setSessions: (s: ChatSession[]) => void;
  setActiveId: (id: number | null) => void;
  setMessages: (m: ChatMessage[]) => void;
  setMessagesLoading: (b: boolean) => void;
  setSending: (b: boolean) => void;
  setPendingApproval: (p: PendingApproval | null) => void;
  setPendingClarification: (p: PendingClarification | null) => void;
  addCodeExecution: (exec: CodeExecution) => void; // id 기준 upsert
  clearCodeExecutions: () => void;
  setSelectedModelId: (id: number | null) => void;
  setSelectedRagGroup: (group: string | null) => void;
  setSelectedSkillIds: (ids: string[]) => void;
  setActiveProjectId: (id: string | null) => void;
  setActiveAssistant: (id: string | null, name?: string | null) => void;

  appendMessages: (...m: ChatMessage[]) => void;
  updateLastContent: (updater: (prev: string) => string) => void;
  markLastAssistantAborted: () => void;
  dropLastAssistant: () => void;

  upsertSessionFront: (s: ChatSession) => void;
  patchSessionTitle: (id: number, title: string) => void;
  removeSession: (id: number) => void;
}

export const useChatStore = create<ChatStore>((set) => ({
  sessions: [],
  activeId: null,
  messages: [],
  messagesLoading: false,
  sending: false,
  pendingApproval: null,
  pendingClarification: null,
  codeExecutions: [],
  selectedModelId: null,
  selectedRagGroup: null,
  selectedSkillIds: [],
  activeProjectId: null,
  activeAssistantId: null,
  activeAssistantName: null,

  setSessions: (sessions) => set({ sessions }),
  setActiveId: (activeId) => set({ activeId }),
  setMessages: (messages) => set({ messages }),
  setMessagesLoading: (messagesLoading) => set({ messagesLoading }),
  setSending: (sending) => set({ sending }),
  setPendingApproval: (pendingApproval) => set({ pendingApproval }),
  setPendingClarification: (pendingClarification) =>
    set({ pendingClarification }),
  // 같은 id가 다시 오면(상태 변화 등) 교체, 아니면 추가 — 턴당 여러 실행 가능.
  addCodeExecution: (exec) =>
    set((s) => {
      const i = s.codeExecutions.findIndex((e) => e.id === exec.id);
      if (i === -1) return { codeExecutions: [...s.codeExecutions, exec] };
      const next = s.codeExecutions.slice();
      next[i] = exec;
      return { codeExecutions: next };
    }),
  clearCodeExecutions: () => set({ codeExecutions: [] }),
  setSelectedModelId: (selectedModelId) => set({ selectedModelId }),
  setSelectedRagGroup: (selectedRagGroup) => set({ selectedRagGroup }),
  setSelectedSkillIds: (selectedSkillIds) => set({ selectedSkillIds }),
  setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
  // 어시스턴트 선택 시 프로젝트 컨텍스트는 해제한다(상호 배타).
  setActiveAssistant: (activeAssistantId, activeAssistantName = null) =>
    set({
      activeAssistantId,
      activeAssistantName,
      ...(activeAssistantId ? { activeProjectId: null } : {}),
    }),

  appendMessages: (...m) => set((s) => ({ messages: [...s.messages, ...m] })),
  updateLastContent: (updater) =>
    set((s) => {
      if (s.messages.length === 0) return s;
      const next = s.messages.slice();
      const last = next[next.length - 1];
      next[next.length - 1] = { ...last, content: updater(last.content) };
      return { messages: next };
    }),
  // 중단: 마지막 assistant 버블을 aborted로 표시(부분 응답 보존 + "중단됨" 배지).
  // 내용이 비어 있으면(아무 토큰도 안 옴) 빈 버블을 제거한다.
  markLastAssistantAborted: () =>
    set((s) => {
      const next = s.messages.slice();
      const last = next[next.length - 1];
      if (!last || last.role !== 'assistant') return s;
      if (!last.content) {
        next.pop();
      } else {
        next[next.length - 1] = { ...last, status: 'aborted' };
      }
      return { messages: next };
    }),
  dropLastAssistant: () =>
    set((s) => {
      const next = s.messages.slice();
      if (next.length && next[next.length - 1].role === 'assistant') next.pop();
      return { messages: next };
    }),

  upsertSessionFront: (sess) =>
    set((s) => ({
      sessions: [sess, ...s.sessions.filter((x) => x.id !== sess.id)],
    })),
  patchSessionTitle: (id, title) =>
    set((s) => ({
      sessions: s.sessions.map((x) => (x.id === id ? { ...x, title } : x)),
    })),
  removeSession: (id) =>
    set((s) => ({
      sessions: s.sessions.filter((x) => x.id !== id),
      ...(s.activeId === id ? { activeId: null, messages: [] } : {}),
    })),
}));
