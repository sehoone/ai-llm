'use client';

import * as React from 'react';
import { ChevronDown, ChevronRight, Loader2, Terminal } from 'lucide-react';
import type { CodeExecution } from '@/api/chat';
import { useChatStore } from '@/stores/chat-store';

/** 호스티드 code interpreter 실행 코드 패널 (ADR-0036 2단계).
 *
 * azure 어시스턴트가 코드를 샌드박스에서 실행하면 실행된 Python을 접이식으로 보여준다.
 * 실행 결과는 답변 본문으로 흐르므로 여기선 코드만 표시(라이브 전용 — 영속 안 함). */
function ExecutionItem({ exec }: { exec: CodeExecution }) {
  const [open, setOpen] = React.useState(false);
  const running = exec.status && exec.status !== 'completed';
  return (
    <div className='overflow-hidden rounded-lg border border-border bg-muted/40'>
      <button
        type='button'
        onClick={() => setOpen((v) => !v)}
        className='flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-muted-foreground transition hover:bg-accent'
      >
        {open ? (
          <ChevronDown className='size-3.5 shrink-0' />
        ) : (
          <ChevronRight className='size-3.5 shrink-0' />
        )}
        {running ? (
          <Loader2 className='size-3.5 shrink-0 animate-spin' />
        ) : (
          <Terminal className='size-3.5 shrink-0' />
        )}
        <span>{running ? '코드 실행 중…' : '코드 실행됨'}</span>
      </button>
      {open && (
        <pre className='overflow-x-auto border-t border-border bg-background px-3 py-2 text-xs leading-relaxed'>
          <code>{exec.code}</code>
        </pre>
      )}
    </div>
  );
}

export function CodeExecutionPanel() {
  const executions = useChatStore((s) => s.codeExecutions);
  if (executions.length === 0) return null;
  return (
    <div className='flex flex-col gap-1.5'>
      {executions.map((e) => (
        <ExecutionItem key={e.id} exec={e} />
      ))}
    </div>
  );
}
