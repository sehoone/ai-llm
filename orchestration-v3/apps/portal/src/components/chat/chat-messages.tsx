'use client';

import * as React from 'react';
import type { ClarifyAnswer } from '@/api/chat';
import { useChatStore } from '@/stores/chat-store';
import { Skeleton } from '@/components/ui/skeleton';
import { ApprovalCard } from '@/components/chat/approval-card';
import { AssistantCatalog } from '@/components/chat/assistant-catalog';
import { ClarificationCard } from '@/components/chat/clarification-card';
import { CodeExecutionPanel } from '@/components/chat/code-execution-panel';
import { EmptyState } from '@/components/chat/empty-state';
import { MessageBubble } from '@/components/chat/message-bubble';

function MessagesSkeleton() {
  return (
    <div className='mx-auto max-w-3xl space-y-6 px-4 py-6'>
      {[0, 1, 2].map((i) => (
        <div key={i} className='space-y-4'>
          <div className='flex justify-end'>
            <Skeleton className='h-10 w-1/2 rounded-2xl' />
          </div>
          <div className='space-y-2'>
            <Skeleton className='h-4 w-11/12' />
            <Skeleton className='h-4 w-4/5' />
            <Skeleton className='h-4 w-2/3' />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChatMessages({
  onRegenerate,
  onPickPrompt,
  onApprovalDecision,
  onClarify,
}: {
  onRegenerate: () => void;
  onPickPrompt: (prompt: string) => void;
  onApprovalDecision: (approved: boolean) => void;
  onClarify: (answer: ClarifyAnswer) => void;
}) {
  const messages = useChatStore((s) => s.messages);
  const sending = useChatStore((s) => s.sending);
  const messagesLoading = useChatStore((s) => s.messagesLoading);
  const activeId = useChatStore((s) => s.activeId);
  const activeProjectId = useChatStore((s) => s.activeProjectId);
  const activeAssistantId = useChatStore((s) => s.activeAssistantId);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const pinnedRef = React.useRef(true); // 사용자가 바닥 근처면 자동 스크롤 유지

  const onScroll = React.useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }, []);

  React.useEffect(() => {
    const el = containerRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  if (messagesLoading && messages.length === 0) {
    return (
      <div className='flex-1 overflow-y-auto'>
        <MessagesSkeleton />
      </div>
    );
  }

  if (messages.length === 0) {
    // "일반 대화" 새 진입(세션·프로젝트·어시스턴트 미선택) = 어시스턴트 카탈로그.
    // 자유 대화 없음 — 어시스턴트를 골라야 시작한다. 어시스턴트 선택 후엔 일반 안내(프리필 제안).
    const showCatalog =
      activeId == null && !activeProjectId && !activeAssistantId;
    return (
      <div className='flex-1 overflow-y-auto'>
        {showCatalog ? (
          <AssistantCatalog />
        ) : (
          <EmptyState onPick={onPickPrompt} />
        )}
      </div>
    );
  }

  const lastIndex = messages.length - 1;
  return (
    <div
      ref={containerRef}
      onScroll={onScroll}
      className='flex-1 overflow-y-auto'
    >
      <div className='mx-auto max-w-3xl space-y-5 px-4 py-6'>
        {messages.map((m, i) => {
          const isLast = i === lastIndex;
          const streaming = sending && isLast && m.role === 'assistant';
          const showActions =
            m.role === 'assistant' && !streaming && m.content.length > 0;
          // 호스티드 code interpreter 실행 코드는 마지막 assistant 턴 위에 표시(ADR-0036 2단계).
          const showCode = isLast && m.role === 'assistant';
          return (
            <div key={m.id} className='space-y-2'>
              {showCode && <CodeExecutionPanel />}
              <MessageBubble
                message={m}
                streaming={streaming}
                showActions={showActions}
                onRegenerate={isLast && !sending ? onRegenerate : undefined}
              />
            </div>
          );
        })}
        <ApprovalCard onDecision={onApprovalDecision} />
        <ClarificationCard onSubmit={onClarify} />
      </div>
    </div>
  );
}
