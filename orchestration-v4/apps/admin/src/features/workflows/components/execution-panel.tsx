'use client';

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  SkipForward,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { SSEEvent } from '@/api/workflows';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface ExecutionLog {
  id: string;
  event: SSEEvent;
  timestamp: Date;
}

interface ExecutionPanelProps {
  logs: ExecutionLog[];
  isRunning: boolean;
  finalOutput: Record<string, any> | null;
  error: string | null;
  className?: string;
}

const EventIcon = ({ type }: { type: string }) => {
  if (type === 'node_start')
    return <Loader2 className='h-3.5 w-3.5 animate-spin text-blue-500' />;
  if (type === 'node_complete')
    return <CheckCircle2 className='h-3.5 w-3.5 text-green-500' />;
  if (type === 'node_failed')
    return <XCircle className='h-3.5 w-3.5 text-red-500' />;
  if (type === 'node_skipped')
    return <SkipForward className='h-3.5 w-3.5 text-muted-foreground' />;
  if (type === 'execution_complete')
    return <CheckCircle2 className='h-3.5 w-3.5 text-green-600' />;
  if (type === 'execution_failed')
    return <XCircle className='h-3.5 w-3.5 text-red-600' />;
  return null;
};

function formatEvent(e: SSEEvent): string {
  switch (e.type) {
    case 'node_start':
      return `[${e.nodeType}] ${e.nodeId} — 실행 시작`;
    case 'node_complete':
      return `[${e.nodeType}] ${e.nodeId} — 완료`;
    case 'node_failed':
      return `[${e.nodeType}] ${e.nodeId} — 실패: ${e.error}`;
    case 'node_skipped':
      return `${e.nodeId} — 스킵됨`;
    case 'execution_complete':
      return `워크플로우 실행 완료`;
    case 'execution_failed':
      return `워크플로우 실패: ${e.error}`;
    default:
      return JSON.stringify(e);
  }
}

export function ExecutionPanel({
  logs,
  isRunning,
  finalOutput,
  error,
  className,
}: ExecutionPanelProps) {
  const [collapsed, setCollapsed] = useState(false);

  const hasContent = logs.length > 0 || isRunning;

  if (!hasContent && !error && !finalOutput) return null;

  return (
    <div
      className={cn(
        'flex flex-col border-t bg-background',
        collapsed ? 'h-10' : 'h-56',
        className
      )}
    >
      {/* Header */}
      <div
        className='flex shrink-0 cursor-pointer items-center gap-2 border-b px-4 py-2 select-none'
        onClick={() => setCollapsed((p) => !p)}
      >
        {isRunning ? (
          <Loader2 className='h-3.5 w-3.5 animate-spin text-blue-500' />
        ) : error ? (
          <XCircle className='h-3.5 w-3.5 text-red-500' />
        ) : finalOutput ? (
          <CheckCircle2 className='h-3.5 w-3.5 text-green-500' />
        ) : null}
        <span className='text-xs font-semibold'>실행 로그</span>
        {isRunning && (
          <Badge variant='secondary' className='h-4 px-1.5 text-[10px]'>
            Running
          </Badge>
        )}
        <Button variant='ghost' size='icon' className='ml-auto h-6 w-6'>
          {collapsed ? (
            <ChevronUp className='h-3.5 w-3.5' />
          ) : (
            <ChevronDown className='h-3.5 w-3.5' />
          )}
        </Button>
      </div>

      {!collapsed && (
        <div className='flex flex-1 overflow-hidden'>
          {/* Log stream */}
          <div className='flex-1 space-y-1 overflow-y-auto p-3 font-mono text-[11px]'>
            {logs.map((log) => (
              <div key={log.id} className='flex items-start gap-2'>
                <span className='mt-0.5 shrink-0 text-muted-foreground'>
                  {log.timestamp.toLocaleTimeString()}
                </span>
                <EventIcon type={log.event.type} />
                <span
                  className={cn(
                    log.event.type === 'node_failed' ||
                      log.event.type === 'execution_failed'
                      ? 'text-red-500'
                      : log.event.type === 'execution_complete'
                        ? 'font-semibold text-green-600'
                        : 'text-foreground'
                  )}
                >
                  {formatEvent(log.event)}
                </span>
              </div>
            ))}
            {isRunning && (
              <div className='flex items-center gap-2 text-muted-foreground'>
                <Loader2 className='h-3 w-3 animate-spin' />
                <span>실행 중...</span>
              </div>
            )}
          </div>

          {/* Final output panel */}
          {finalOutput && (
            <div className='w-72 overflow-y-auto border-l p-3'>
              <p className='mb-2 text-[11px] font-semibold text-muted-foreground'>
                최종 출력
              </p>
              <pre className='font-mono text-[11px] break-all whitespace-pre-wrap text-foreground'>
                {JSON.stringify(finalOutput, null, 2)}
              </pre>
            </div>
          )}
          {error && (
            <div className='w-72 overflow-y-auto border-l p-3'>
              <p className='mb-2 text-[11px] font-semibold text-red-500'>
                오류
              </p>
              <pre className='font-mono text-[11px] whitespace-pre-wrap text-red-500'>
                {error}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
