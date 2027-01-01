'use client';

import { Info } from 'lucide-react';
import { useActiveMenu } from '@/hooks/use-menus';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

// 전역 페이지 상단 바 (ADR-0037 §H3) — 현재 메뉴 제목 + ⓘ(hover 시 설명 tooltip).
// 설명은 사이드바가 아니라 "메뉴로 들어간 페이지"에서만 노출한다. 매칭 메뉴가 없으면 숨김.
export function PageHeaderBar() {
  const active = useActiveMenu();
  if (!active) return null;
  return (
    <div className='flex h-11 shrink-0 items-center gap-1.5 border-b px-4 text-sm font-medium'>
      <span>{active.title}</span>
      {active.description && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type='button'
              aria-label='메뉴 설명'
              className='text-muted-foreground transition hover:text-foreground'
            >
              <Info className='size-4' />
            </button>
          </TooltipTrigger>
          <TooltipContent side='right' className='max-w-xs'>
            {active.description}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
