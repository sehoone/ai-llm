import { MessageSquare, Mic, Workflow } from 'lucide-react';
import type { ActivityItem } from '@/api/dashboard';
import { Badge } from '@/components/ui/badge';

const ICON = {
  chat: MessageSquare,
  meeting: Mic,
  workflow: Workflow,
} as const;

const TYPE_LABEL = {
  chat: '대화',
  meeting: '회의록',
  workflow: '워크플로우',
} as const;

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** 여러 도메인(대화·회의·워크플로우)을 병합한 최신 활동 피드. */
export function RecentActivity({ items }: { items: ActivityItem[] }) {
  if (items.length === 0) {
    return (
      <p className='text-sm text-muted-foreground'>최근 활동이 없습니다.</p>
    );
  }

  return (
    <div className='space-y-6'>
      {items.map((it, i) => {
        const Icon = ICON[it.type as keyof typeof ICON] ?? MessageSquare;
        return (
          <div key={i} className='flex items-center gap-4'>
            <div className='flex h-9 w-9 items-center justify-center rounded-full border text-muted-foreground'>
              <Icon className='h-4 w-4' />
            </div>
            <div className='flex flex-1 flex-wrap items-center justify-between gap-1'>
              <div className='space-y-1'>
                <p className='line-clamp-1 text-sm leading-none font-medium'>
                  {it.title}
                </p>
                <p className='text-xs text-muted-foreground'>
                  {TYPE_LABEL[it.type as keyof typeof TYPE_LABEL] ?? it.type}
                  {' · '}
                  user #{it.userId}
                  {' · '}
                  {formatWhen(it.createdAt)}
                </p>
              </div>
              {it.status ? (
                <Badge variant='outline' className='text-xs'>
                  {it.status}
                </Badge>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
