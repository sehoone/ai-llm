'use client';

import { useEffect, useState } from 'react';
import { formatDistanceToNow, format } from 'date-fns';
import { ko } from 'date-fns/locale';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  SkipForward,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  workflowApi,
  type WorkflowExecution,
  type ExecutionListItem,
  type NodeExecution,
} from '@/api/workflows';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Header } from '@/components/layout/header';
import { Main } from '@/components/layout/main';

// ── Status helpers ────────────────────────────────────────────────────────────

function StatusIcon({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  if (status === 'completed')
    return <CheckCircle2 className={cn('h-4 w-4 text-green-500', className)} />;
  if (status === 'failed')
    return <XCircle className={cn('h-4 w-4 text-red-500', className)} />;
  if (status === 'running')
    return (
      <Loader2
        className={cn('h-4 w-4 animate-spin text-blue-500', className)}
      />
    );
  if (status === 'skipped')
    return (
      <SkipForward className={cn('h-4 w-4 text-muted-foreground', className)} />
    );
  return <Clock className={cn('h-4 w-4 text-muted-foreground', className)} />;
}

function StatusBadge({ status }: { status: string }) {
  const variants: Record<string, string> = {
    completed:
      'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
    failed: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
    running: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
    pending: 'bg-muted text-muted-foreground',
  };
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-[10px] font-semibold',
        variants[status] ?? variants.pending
      )}
    >
      {status}
    </span>
  );
}

function duration(start: string, end: string | null): string {
  if (!end) return '–';
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

// ── Node Execution Row ────────────────────────────────────────────────────────

function NodeRow({ ne }: { ne: NodeExecution }) {
  const [expanded, setExpanded] = useState(false);
  const hasDetail = ne.outputData || ne.error || ne.inputData;

  return (
    <div className='overflow-hidden rounded-lg border'>
      <button
        className='flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/40'
        onClick={() => hasDetail && setExpanded((p) => !p)}
      >
        <StatusIcon status={ne.status} className='h-3.5 w-3.5 shrink-0' />
        <span className='w-28 shrink-0 truncate font-mono text-xs text-muted-foreground'>
          {ne.nodeId}
        </span>
        <Badge variant='outline' className='h-4 shrink-0 px-1.5 text-[10px]'>
          {ne.nodeType}
        </Badge>
        <span className='ml-auto shrink-0 text-[11px] text-muted-foreground'>
          {duration(ne.createdAt, ne.completedAt)}
        </span>
        {hasDetail &&
          (expanded ? (
            <ChevronDown className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
          ) : (
            <ChevronRight className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
          ))}
      </button>
      {expanded && (
        <div className='space-y-3 border-t bg-muted/20 px-4 py-3'>
          {ne.error && (
            <div>
              <p className='mb-1 text-[11px] font-semibold text-red-500'>
                오류
              </p>
              <pre className='font-mono text-[11px] break-all whitespace-pre-wrap text-red-500'>
                {ne.error}
              </pre>
            </div>
          )}
          {ne.inputData && Object.keys(ne.inputData).length > 0 && (
            <div>
              <p className='mb-1 text-[11px] font-semibold text-muted-foreground'>
                입력
              </p>
              <pre className='font-mono text-[11px] break-all whitespace-pre-wrap text-foreground/80'>
                {JSON.stringify(ne.inputData, null, 2)}
              </pre>
            </div>
          )}
          {ne.outputData && (
            <div>
              <p className='mb-1 text-[11px] font-semibold text-muted-foreground'>
                출력
              </p>
              <pre className='font-mono text-[11px] break-all whitespace-pre-wrap text-foreground/80'>
                {JSON.stringify(ne.outputData, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Execution Detail Modal ────────────────────────────────────────────────────

function ExecutionDetail({ execution }: { execution: WorkflowExecution }) {
  return (
    <div className='space-y-4'>
      {/* Summary row */}
      <div className='flex items-center gap-4 rounded-xl border bg-card p-4'>
        <StatusIcon status={execution.status} className='h-5 w-5' />
        <div>
          <p className='text-sm font-semibold'>{execution.id.slice(0, 8)}…</p>
          <p className='text-[11px] text-muted-foreground'>
            {format(new Date(execution.createdAt), 'yyyy-MM-dd HH:mm:ss')}
            {' · '}
            {duration(execution.createdAt, execution.completedAt)}
          </p>
        </div>
        <StatusBadge status={execution.status} />
      </div>

      {/* Error */}
      {execution.error && (
        <div className='rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/20'>
          <p className='mb-1 text-xs font-semibold text-red-600'>실행 오류</p>
          <pre className='font-mono text-[11px] whitespace-pre-wrap text-red-600'>
            {execution.error}
          </pre>
        </div>
      )}

      {/* Final output */}
      {execution.outputData && (
        <div className='rounded-lg border p-3'>
          <p className='mb-2 text-xs font-semibold text-muted-foreground'>
            최종 출력
          </p>
          <pre className='font-mono text-[11px] break-all whitespace-pre-wrap'>
            {JSON.stringify(execution.outputData, null, 2)}
          </pre>
        </div>
      )}

      {/* Node executions */}
      {execution.nodeExecutions.length > 0 && (
        <div className='space-y-2'>
          <p className='text-xs font-semibold text-muted-foreground'>
            노드별 실행 ({execution.nodeExecutions.length})
          </p>
          {execution.nodeExecutions.map((ne) => (
            <NodeRow key={ne.id} ne={ne} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Main Executions Page ──────────────────────────────────────────────────────

interface ExecutionsProps {
  workflowId: string;
}

export function WorkflowExecutions({ workflowId }: ExecutionsProps) {
  const router = useRouter();
  const [list, setList] = useState<ExecutionListItem[]>([]);
  const [selected, setSelected] = useState<WorkflowExecution | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // effect보다 먼저 선언 — 선언 전 참조(react-hooks/immutability) 방지
  const loadDetail = async (execId: string) => {
    setLoadingDetail(true);
    try {
      const detail = await workflowApi.getExecution(execId);
      setSelected(detail);
    } catch (err) {
      logger.error('Failed to load execution detail', err);
      toast.error('실행 상세 로드 실패');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    workflowApi
      .listExecutions(workflowId)
      .then((data) => {
        setList(data);
        if (data.length > 0) loadDetail(data[0].id);
      })
      .catch((err) => {
        logger.error('Failed to load executions', err);
        toast.error('실행 목록 로드 실패');
      })
      .finally(() => setLoading(false));
  }, [workflowId]);

  return (
    <>
      <Header fixed>
        <Button
          variant='ghost'
          size='sm'
          onClick={() => router.push(`/workflows/${workflowId}/edit`)}
        >
          <ArrowLeft className='mr-1 h-4 w-4' /> 에디터로
        </Button>
        <span className='ml-3 text-sm font-medium'>실행 히스토리</span>
      </Header>

      <Main className='flex gap-6 overflow-hidden'>
        {/* Left: execution list */}
        <div className='flex w-72 shrink-0 flex-col gap-2'>
          <p className='text-xs font-semibold text-muted-foreground'>
            전체 실행 {list.length}건
          </p>
          {loading && (
            <p className='text-sm text-muted-foreground'>로딩 중...</p>
          )}
          {list.map((exec) => (
            <button
              key={exec.id}
              onClick={() => loadDetail(exec.id)}
              className={cn(
                'flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors hover:bg-muted/50',
                selected?.id === exec.id && 'border-primary bg-primary/5'
              )}
            >
              <StatusIcon status={exec.status} className='shrink-0' />
              <div className='min-w-0'>
                <p className='truncate font-mono text-xs text-muted-foreground'>
                  {exec.id.slice(0, 12)}…
                </p>
                <p className='text-[11px] text-muted-foreground'>
                  {formatDistanceToNow(new Date(exec.createdAt), {
                    addSuffix: true,
                    locale: ko,
                  })}
                </p>
              </div>
              <StatusBadge status={exec.status} />
            </button>
          ))}
          {!loading && list.length === 0 && (
            <p className='py-8 text-center text-sm text-muted-foreground'>
              실행 기록 없음
            </p>
          )}
        </div>

        {/* Right: execution detail */}
        <div className='flex-1 overflow-y-auto'>
          {loadingDetail && (
            <div className='flex items-center justify-center py-16 text-muted-foreground'>
              <Loader2 className='mr-2 h-5 w-5 animate-spin' /> 로딩 중...
            </div>
          )}
          {!loadingDetail && selected && (
            <ExecutionDetail execution={selected} />
          )}
          {!loadingDetail && !selected && !loading && (
            <div className='py-16 text-center text-sm text-muted-foreground'>
              좌측에서 실행을 선택하세요
            </div>
          )}
        </div>
      </Main>
    </>
  );
}
