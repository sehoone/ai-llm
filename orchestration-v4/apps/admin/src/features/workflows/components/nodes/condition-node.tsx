import type { NodeProps } from '@xyflow/react';
import { GitBranch } from 'lucide-react';
import type { ExecutionStatus } from '@/api/workflows';
import { BaseNodeWrapper } from './base-node';

interface ConditionNodeData {
  left?: string;
  operator?: string;
  right?: string;
  __status?: ExecutionStatus | 'skipped';
  [key: string]: unknown;
}

export function ConditionNode({ data, selected }: NodeProps) {
  const d = data as ConditionNodeData;

  return (
    <BaseNodeWrapper selected={selected} status={d.__status} conditionOutputs>
      <div className='flex items-center gap-2 border-b px-3 py-2'>
        <div className='rounded-md bg-amber-500/15 p-1'>
          <GitBranch className='h-3.5 w-3.5 text-amber-600' />
        </div>
        <span className='text-xs font-semibold text-amber-700 dark:text-amber-400'>
          Condition
        </span>
      </div>
      <div className='space-y-1 px-3 py-2'>
        <div className='truncate font-mono text-[11px] text-muted-foreground'>
          {d.left || <span className='italic'>left operand</span>}
        </div>
        <div className='text-center text-[11px] font-semibold text-foreground'>
          {d.operator || 'not_empty'}
        </div>
        {d.right && (
          <div className='truncate font-mono text-[11px] text-muted-foreground'>
            {d.right}
          </div>
        )}
        {/* Branch labels */}
        <div className='flex flex-col items-end justify-end gap-2 pt-1'>
          <span className='text-[10px] font-medium text-green-600'>true ↗</span>
          <span className='text-[10px] font-medium text-red-500'>false ↘</span>
        </div>
      </div>
    </BaseNodeWrapper>
  );
}
