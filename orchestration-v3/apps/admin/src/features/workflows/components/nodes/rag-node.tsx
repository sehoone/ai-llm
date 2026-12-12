import type { NodeProps } from '@xyflow/react';
import { Database } from 'lucide-react';
import type { ExecutionStatus } from '@/api/workflows';
import { BaseNodeWrapper } from './base-node';

interface RAGNodeData {
  ragKey?: string;
  ragType?: string;
  query?: string;
  limit?: number;
  __status?: ExecutionStatus | 'skipped';
  [key: string]: unknown;
}

export function RAGNode({ data, selected }: NodeProps) {
  const d = data as RAGNodeData;

  return (
    <BaseNodeWrapper selected={selected} status={d.__status}>
      <div className='flex items-center gap-2 border-b px-3 py-2'>
        <div className='rounded-md bg-cyan-500/15 p-1'>
          <Database className='h-3.5 w-3.5 text-cyan-600' />
        </div>
        <span className='text-xs font-semibold text-cyan-700 dark:text-cyan-400'>
          RAG
        </span>
        {d.ragKey && (
          <span className='ml-auto max-w-[90px] truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground'>
            {d.ragKey}
          </span>
        )}
      </div>
      <div className='px-3 py-2'>
        {d.query ? (
          <p className='line-clamp-2 font-mono text-[11px] text-muted-foreground'>
            {d.query}
          </p>
        ) : (
          <p className='text-[11px] text-muted-foreground italic'>
            쿼리 미설정
          </p>
        )}
        <p className='mt-1 text-[10px] text-muted-foreground'>
          {d.ragType ?? 'chatbot_shared'} · limit {d.limit ?? 5}
        </p>
      </div>
    </BaseNodeWrapper>
  );
}
