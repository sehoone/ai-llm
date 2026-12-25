import { Handle, Position } from '@xyflow/react';
import type { ExecutionStatus } from '@/api/workflows';
import { cn } from '@/lib/utils';

interface BaseNodeProps {
  children: React.ReactNode;
  className?: string;
  status?: ExecutionStatus | 'skipped';
  selected?: boolean;
  hasInput?: boolean;
  hasOutput?: boolean;
  // condition nodes have two output handles
  conditionOutputs?: boolean;
}

const STATUS_RING: Record<string, string> = {
  running: 'ring-2 ring-blue-500 ring-offset-1',
  completed: 'ring-2 ring-green-500 ring-offset-1',
  failed: 'ring-2 ring-red-500 ring-offset-1',
  skipped: 'opacity-40',
};

export function BaseNodeWrapper({
  children,
  className,
  status,
  selected,
  hasInput = true,
  hasOutput = true,
  conditionOutputs = false,
}: BaseNodeProps) {
  return (
    <div
      className={cn(
        'max-w-[260px] min-w-[200px] rounded-xl border bg-card text-card-foreground shadow-sm',
        selected && 'ring-2 ring-primary ring-offset-1',
        status && STATUS_RING[status],
        className
      )}
    >
      {hasInput && (
        <Handle
          type='target'
          position={Position.Left}
          className='!h-3 !w-3 !border-2 !border-background !bg-muted-foreground'
        />
      )}
      {children}
      {hasOutput && !conditionOutputs && (
        <Handle
          type='source'
          position={Position.Right}
          className='!h-3 !w-3 !border-2 !border-background !bg-muted-foreground'
        />
      )}
      {conditionOutputs && (
        <>
          <Handle
            type='source'
            id='true'
            position={Position.Right}
            style={{ top: '35%' }}
            className='!h-3 !w-3 !border-2 !border-background !bg-green-500'
          />
          <Handle
            type='source'
            id='false'
            position={Position.Right}
            style={{ top: '65%' }}
            className='!h-3 !w-3 !border-2 !border-background !bg-red-500'
          />
        </>
      )}
    </div>
  );
}
