'use client';

import * as React from 'react';
import { Plug, Puzzle, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { pluginsApi, type Plugin, type PluginItem } from '@/api/plugins';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { ITEM_LABEL } from './ui';

// 플러그인 상세 시트 (ADR-0030). 포함 기능(items) 로드 + 연결/해제를 자체 소유하고,
// 연결 상태 변경은 onInstalledChange로 부모에 올린다.
export function PluginDetailSheet({
  plugin,
  catName,
  onClose,
  onInstalledChange,
}: {
  plugin: Plugin | null;
  catName: (id: string | null) => string;
  onClose: () => void;
  onInstalledChange: (id: string, installed: boolean) => void;
}) {
  // 로드 결과를 소속 pluginId와 함께 보관 → pluginId가 바뀌면 렌더 중 파생으로 즉시 비우고
  // (이전 플러그인 항목 깜빡임 방지) 새 로드가 끝날 때까지 빈 목록을 보인다.
  const [loaded, setLoaded] = React.useState<{
    id: string;
    items: PluginItem[];
  } | null>(null);
  const [busy, setBusy] = React.useState(false);

  // 연결 토글만으로 plugin 참조가 바뀌어도 재조회하지 않도록 id에만 의존.
  const pluginId = plugin?.id ?? null;
  React.useEffect(() => {
    if (!pluginId) return;
    let cancelled = false;
    pluginsApi
      .detail(pluginId)
      .then((d) => {
        if (!cancelled) setLoaded({ id: pluginId, items: d.items });
      })
      .catch(() => {
        /* 기본 정보만 */
      });
    return () => {
      cancelled = true;
    };
  }, [pluginId]);

  const items = loaded?.id === pluginId ? loaded.items : [];

  async function connect(p: Plugin) {
    setBusy(true);
    try {
      await pluginsApi.install(p.id);
      onInstalledChange(p.id, true);
      toast.success(`"${p.name}"을(를) 연결했습니다.`);
    } catch {
      toast.error('연결에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(p: Plugin) {
    setBusy(true);
    try {
      await pluginsApi.uninstall(p.id);
      onInstalledChange(p.id, false);
    } catch {
      toast.error('연결 해제에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={plugin !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side='right' className='overflow-y-auto'>
        {plugin && (
          <div className='flex h-full flex-col gap-4 p-6'>
            <div className='flex items-start gap-3'>
              <span
                className='flex size-12 shrink-0 items-center justify-center rounded-xl'
                style={{
                  backgroundColor: `${plugin.color}1a`,
                  color: plugin.color,
                }}
              >
                <Puzzle className='size-6' />
              </span>
              <div className='min-w-0 flex-1'>
                <SheetTitle className='truncate'>{plugin.name}</SheetTitle>
                <div className='text-xs text-muted-foreground'>
                  {catName(plugin.categoryId)} · v{plugin.version}
                </div>
              </div>
            </div>
            <p className='text-sm text-muted-foreground'>
              {plugin.description || '설명 없음'}
            </p>
            <div>
              <div className='mb-2 text-xs font-semibold text-muted-foreground'>
                포함 기능
              </div>
              {items.length === 0 ? (
                <p className='text-xs text-muted-foreground'>번들 구성 없음</p>
              ) : (
                <ul className='space-y-1.5'>
                  {items.map((it) => (
                    <li key={it.id} className='flex items-center gap-2 text-sm'>
                      {it.itemType === 'skill' ? (
                        <Sparkles className='size-4 text-muted-foreground' />
                      ) : (
                        <Plug className='size-4 text-muted-foreground' />
                      )}
                      <span className='rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground'>
                        {ITEM_LABEL[it.itemType] ?? it.itemType}
                      </span>
                      <span className='truncate text-muted-foreground'>
                        {it.refId || (it.config?.tool as string) || '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className='mt-auto'>
              {plugin.installed ? (
                <Button
                  variant='outline'
                  className='w-full'
                  disabled={busy}
                  onClick={() => disconnect(plugin)}
                >
                  연결 해제
                </Button>
              ) : (
                <Button
                  className='w-full'
                  disabled={busy}
                  onClick={() => connect(plugin)}
                >
                  연결
                </Button>
              )}
              <p className='mt-2 text-center text-[11px] text-muted-foreground'>
                외부 도구는 챗에서 실행 전 승인(HITL)을 거칩니다.
              </p>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
