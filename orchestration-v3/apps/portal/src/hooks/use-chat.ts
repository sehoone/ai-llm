'use client';

import { useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { artifactApi } from '@/api/artifacts';
import {
  chatApi,
  regenerate as apiRegenerate,
  streamMessage,
  submitApprovals,
  submitClarify,
  type ApprovalDecision,
  type AttachmentMeta,
  type ClarifyAnswer,
  type FileAttachment,
  type StreamCallbacks,
} from '@/api/chat';
import { useArtifactStore } from '@/stores/artifact-store';
import { useChatStore } from '@/stores/chat-store';
import { fileToBase64 } from '@/lib/files';

const FLUSH_MS = 60; // 토큰 반영 throttle — 스트리밍 중 마크다운 재파싱 빈도 제한

const getState = useChatStore.getState;
const getArt = useArtifactStore.getState;

/** 세션의 아티팩트 요약을 로드해 스토어에 병합(실패는 무시 — 아티팩트는 선택적). */
async function loadArtifacts(sessionId: number): Promise<void> {
  try {
    getArt().mergeSummaries(await artifactApi.listBySession(sessionId));
  } catch {
    /* ignore */
  }
}

/** 챗 오케스트레이션: 로드·선택·전송·중단·재생성·이름변경·삭제. 상태는 chat-store. */
export function useChat() {
  const abortRef = useRef<AbortController | null>(null);
  const bufferRef = useRef('');
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const flush = useCallback(() => {
    const buf = bufferRef.current;
    if (!buf) return;
    bufferRef.current = '';
    getState().updateLastContent((prev) => prev + buf);
  }, []);

  const startFlushing = useCallback(() => {
    if (timerRef.current) return;
    timerRef.current = setInterval(flush, FLUSH_MS);
  }, [flush]);

  const stopFlushing = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /** 스트리밍 1회 구동: throttle 시작 → 콜백 수집 → 종료 시 flush + sending 해제. */
  const drive = useCallback(
    async (
      sessionId: number,
      call: (cb: StreamCallbacks, signal: AbortSignal) => Promise<void>
    ) => {
      const controller = new AbortController();
      abortRef.current = controller;
      startFlushing();
      getState().clearCodeExecutions(); // 새 턴 — 직전 실행 코드 패널 비움
      const cb: StreamCallbacks = {
        onDelta: (t) => {
          bufferRef.current += t;
        },
        // 호스티드 code interpreter 실행 코드(ADR-0036 2단계) — 라이브 패널에 upsert.
        onCodeExecution: (exec) => getState().addCodeExecution(exec),
        onTitle: (title) => getState().patchSessionTitle(sessionId, title),
        onApprovalRequired: (data) => {
          // 스트림이 닫히고 승인 대기 — 승인 카드로 표시(use-chat submitApproval이 재개).
          getState().setPendingApproval({ sessionId, ...data });
        },
        onClarificationRequired: (data) => {
          // 되묻기: 스트림이 닫히고 사용자 응답 대기 — 되묻기 카드로 표시.
          getState().setPendingClarification({ sessionId, ...data });
        },
        onError: (d) => toast.error(d),
        // 아티팩트: 시작 시 패널 자동 오픈, 델타 누적.
        onArtifactStart: (id, type, title) => {
          getArt().startArtifact(id, type, title);
          getArt().openPanel(id);
        },
        onArtifactDelta: (id, delta) => getArt().appendArtifact(id, delta),
        onArtifactEnd: (id, version, artId) =>
          getArt().endArtifact(id, version, artId),
      };
      try {
        await call(cb, controller.signal);
      } finally {
        stopFlushing();
        flush(); // 버퍼에 남은 토큰을 마지막 버블에 먼저 반영(중단 표시보다 선행).
        abortRef.current = null;
        getState().setSending(false);
        // 중단: flush 뒤 마지막 assistant 버블을 "중단됨"으로 표시(부분 응답 보존).
        if (controller.signal.aborted) {
          getState().markLastAssistantAborted();
        } else if (
          // 완료 후 정규화: 서버 메시지로 교체해 첨부 id·assistant id를 확정(다운로드 가능).
          // 승인/되묻기 대기(턴 미완료) 시엔 생략(낙관적 메시지 보존).
          !getState().pendingApproval &&
          !getState().pendingClarification &&
          getState().activeId === sessionId
        ) {
          try {
            getState().setMessages(await chatApi.getMessages(sessionId));
          } catch {
            /* 정규화 실패는 무시 */
          }
          await loadArtifacts(sessionId); // 아티팩트 id·published 확정(publish·지연로드용)
        }
      }
    },
    [startFlushing, stopFlushing, flush]
  );

  const loadSessions = useCallback(async () => {
    try {
      getState().setSessions(await chatApi.listSessions());
    } catch {
      toast.error('대화 목록을 불러오지 못했습니다.');
    }
  }, []);

  const selectSession = useCallback(async (id: number) => {
    const st = getState();
    if (st.sending || st.activeId === id) return;
    st.setActiveId(id);
    st.setPendingApproval(null);
    st.setPendingClarification(null);
    // 기존 세션 선택 시 "새 대화" 어시스턴트 선택은 해제 — 잠금은 세션 자신의 assistantId가 결정.
    st.setActiveAssistant(null);
    st.setMessages([]);
    st.setMessagesLoading(true);
    st.clearCodeExecutions();
    getArt().reset();
    try {
      st.setMessages(await chatApi.getMessages(id));
    } catch {
      toast.error('메시지를 불러오지 못했습니다.');
    } finally {
      getState().setMessagesLoading(false);
    }
    void loadArtifacts(id);
  }, []);

  const newChat = useCallback(() => {
    const st = getState();
    if (st.sending) return;
    st.setActiveId(null);
    st.setMessages([]);
    st.setPendingApproval(null);
    st.setPendingClarification(null);
    st.clearCodeExecutions();
    // "일반 대화" 새 대화는 어시스턴트 카탈로그로 돌아간다 — 선택 해제.
    st.setActiveAssistant(null);
    getArt().reset();
  }, []);

  const send = useCallback(
    async (content: string, files: File[] = []) => {
      const text = content.trim();
      const st = getState();
      if ((!text && files.length === 0) || st.sending) return;
      // 승인·되묻기 대기 중엔 새 전송을 막는다 — 응답 카드로만 진행.
      if (st.pendingApproval || st.pendingClarification) return;
      st.setSending(true);

      let sessionId = st.activeId;
      if (sessionId == null) {
        try {
          // 새 대화가 프로젝트 소속이면 projectId를, 어시스턴트 소속이면 assistantId를 실어 생성한다.
          // 프로젝트=지침·지식 자동 주입, 어시스턴트=프롬프트·모델·도구 강제.
          const s = await chatApi.createSession(
            undefined,
            st.activeProjectId,
            st.activeAssistantId
          );
          sessionId = s.id;
          getState().setActiveId(s.id);
          getState().upsertSessionFront(s);
        } catch {
          toast.error('새 대화를 만들지 못했습니다.');
          getState().setSending(false);
          return;
        }
      }
      if (sessionId == null) {
        getState().setSending(false);
        return;
      }
      const sid = sessionId;

      // 첨부: base64 변환 + 낙관적 메타. content는 min_length=1이라 파일만일 때 기본 문구.
      let fileAttachments: FileAttachment[] | undefined;
      let optimistic: AttachmentMeta[] | undefined;
      if (files.length) {
        try {
          fileAttachments = await Promise.all(
            files.map(async (f) => ({
              filename: f.name,
              contentType: f.type || 'application/octet-stream',
              data: await fileToBase64(f),
            }))
          );
        } catch {
          toast.error('첨부 파일을 읽지 못했습니다.');
          getState().setSending(false);
          return;
        }
        optimistic = files.map((f) => ({
          filename: f.name,
          contentType: f.type,
          fileSize: f.size,
        }));
      }
      const sendText = text || '첨부한 파일을 확인해줘.';

      const uid = Date.now();
      getState().appendMessages(
        { id: uid, role: 'user', content: sendText, attachments: optimistic },
        { id: uid + 1, role: 'assistant', content: '' }
      );
      await drive(sid, (cb, signal) =>
        streamMessage(
          sid,
          sendText,
          cb,
          signal,
          fileAttachments,
          getState().selectedModelId,
          getState().selectedRagGroup,
          getState().selectedSkillIds
        )
      );
    },
    [drive]
  );

  const regenerate = useCallback(async () => {
    const st = getState();
    if (st.activeId == null || st.sending) return;
    const sessionId = st.activeId;
    st.setSending(true);
    getState().dropLastAssistant();
    getState().appendMessages({
      id: Date.now(),
      role: 'assistant',
      content: '',
    });
    await drive(sessionId, (cb, signal) =>
      apiRegenerate(
        sessionId,
        cb,
        signal,
        getState().selectedModelId ?? undefined
      )
    );
  }, [drive]);

  /** 승인/거부 제출 → 그래프 재개. approved=false면 전체 거부. */
  const submitApproval = useCallback(
    async (approved: boolean) => {
      const pending = getState().pendingApproval;
      if (!pending || getState().sending) return;
      const decisions: ApprovalDecision[] = pending.requests.map((r) => ({
        toolCallId: r.toolCallId,
        approved,
      }));
      getState().setPendingApproval(null);
      getState().setSending(true);
      // 재개 content는 이어지는 assistant 턴 — 마지막이 assistant가 아니면 빈 버블 추가.
      const msgs = getState().messages;
      if (!msgs.length || msgs[msgs.length - 1].role !== 'assistant') {
        getState().appendMessages({
          id: Date.now(),
          role: 'assistant',
          content: '',
        });
      }
      await drive(pending.sessionId, (cb, signal) =>
        submitApprovals(
          pending.sessionId,
          pending.groupKey,
          decisions,
          cb,
          signal
        )
      );
    },
    [drive]
  );

  /** 되묻기 응답 제출 → 그래프 재개. answer는 자유입력(text) 또는 보기선택(value). */
  const submitClarification = useCallback(
    async (answer: ClarifyAnswer) => {
      const pending = getState().pendingClarification;
      if (!pending || getState().sending) return;
      getState().setPendingClarification(null);
      getState().setSending(true);
      // 재개 content는 이어지는 assistant 턴 — 마지막이 assistant가 아니면 빈 버블 추가.
      const msgs = getState().messages;
      if (!msgs.length || msgs[msgs.length - 1].role !== 'assistant') {
        getState().appendMessages({
          id: Date.now(),
          role: 'assistant',
          content: '',
        });
      }
      await drive(pending.sessionId, (cb, signal) =>
        submitClarify(pending.sessionId, pending.toolCallId, answer, cb, signal)
      );
    },
    [drive]
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const rename = useCallback(async (id: number, title: string) => {
    const t = title.trim();
    if (!t) return;
    try {
      await chatApi.renameSession(id, t);
      getState().patchSessionTitle(id, t);
    } catch {
      toast.error('이름을 변경하지 못했습니다.');
    }
  }, []);

  const remove = useCallback(async (id: number) => {
    try {
      await chatApi.deleteSession(id);
      getState().removeSession(id);
    } catch {
      toast.error('대화를 삭제하지 못했습니다.');
    }
  }, []);

  return {
    loadSessions,
    selectSession,
    newChat,
    send,
    regenerate,
    stop,
    rename,
    remove,
    submitApproval,
    submitClarification,
  };
}
