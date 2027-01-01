'use client';

import * as React from 'react';
import { Bot } from 'lucide-react';
import { toast } from 'sonner';
import { assistantsApi, type AssistantCatalogItem } from '@/api/assistants';
import { useChatStore } from '@/stores/chat-store';
import { useTenantRouter } from '@/components/tenant-nav';
import { Skeleton } from '@/components/ui/skeleton';

// "일반 대화" 진입 화면 = admin 저작 어시스턴트 카탈로그 (ADR-0033 §7).
// 자유 대화는 없다 — 사용자는 어시스턴트를 골라야 대화를 시작한다(한정 이용).
// 선택 시 store.activeAssistant를 설정하고 컴포저로 포커스를 넘긴다(세션은 첫 전송 때 생성).
export function AssistantCatalog({ onSelected }: { onSelected?: () => void }) {
  const [items, setItems] = React.useState<AssistantCatalogItem[] | null>(null);
  const setActiveAssistant = useChatStore((s) => s.setActiveAssistant);
  const router = useTenantRouter();

  React.useEffect(() => {
    let alive = true;
    assistantsApi
      .catalog()
      .then((rows) => {
        if (alive) setItems(rows);
      })
      .catch(() => {
        if (alive) setItems([]);
        toast.error('어시스턴트 목록을 불러오지 못했습니다.');
      });
    return () => {
      alive = false;
    };
  }, []);

  function pick(a: AssistantCatalogItem) {
    setActiveAssistant(a.id, a.name);
    // 어시스턴트 새 대화 컨텍스트를 URL(`?a=<id>`)에 반영 — 새로고침 시 유지.
    router.push(`/chat?a=${a.id}`);
    onSelected?.();
  }

  return (
    <div className='mx-auto flex h-full max-w-3xl flex-col justify-center gap-8 px-4 py-16'>
      <div className='text-center'>
        <h1 className='text-2xl font-semibold'>어시스턴트를 골라 시작하세요</h1>
        <p className='mt-2 text-sm text-muted-foreground'>
          목적별 전용 어시스턴트로 대화합니다. 프롬프트·모델·도구는 관리자가
          설정합니다.
        </p>
      </div>

      {items === null ? (
        <div className='grid w-full gap-3 sm:grid-cols-2'>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className='h-20 rounded-xl' />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className='rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground'>
          사용 가능한 어시스턴트가 없습니다. 관리자에게 문의하세요.
        </div>
      ) : (
        <div className='grid w-full gap-3 sm:grid-cols-2'>
          {items.map((a) => (
            <button
              key={a.id}
              onClick={() => pick(a)}
              className='flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-start transition hover:bg-accent hover:text-accent-foreground'
            >
              <span
                className='mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg text-white'
                style={{ backgroundColor: a.color || '#6366f1' }}
              >
                <Bot className='size-5' />
              </span>
              <span className='min-w-0'>
                <span className='block truncate font-medium'>{a.name}</span>
                {a.description && (
                  <span className='mt-0.5 line-clamp-2 block text-xs text-muted-foreground'>
                    {a.description}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
