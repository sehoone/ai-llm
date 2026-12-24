import type { NodeProps } from '@xyflow/react';
import { Square } from 'lucide-react';
import type { ExecutionStatus } from '@/api/workflows';
import { BaseNodeWrapper } from './base-node';

interface EndNodeData {
  outputs?: { name: string; value: string }[];
  __status?: ExecutionStatus | 'skipped';
  [key: string]: unknown;
}

export function EndNode({ data, selected }: NodeProps) {
  const d = data as EndNodeData;
  const outputs: { name: string; value: string }[] = d.outputs ?? [];

  return (
    <BaseNodeWrapper hasOutput={false} selected={selected} status={d.__status}>
      <div className='flex items-center gap-2 border-b px-3 py-2'>
        <div className='rounded-md bg-orange-500/15 p-1'>
          <Square className='h-3.5 w-3.5 text-orange-600' fill='currentColor' />
        </div>
        <span className='text-xs font-semibold text-orange-700 dark:text-orange-400'>
          End
        </span>
      </div>
      <div className='space-y-0.5 px-3 py-2'>
        {outputs.length === 0 && (
          <p className='text-[11px] text-muted-foreground italic'>
            Pass-through output
          </p>
        )}
        {outputs.map((o) => (
          <div key={o.name} className='flex items-center gap-1'>
            <span className='font-mono text-[11px] text-foreground'>
              {o.name}
            </span>
            <span className='max-w-[120px] truncate text-[10px] text-muted-foreground'>
              {o.value}
            </span>
          </div>
        ))}
      </div>
    </BaseNodeWrapper>
  );
}
