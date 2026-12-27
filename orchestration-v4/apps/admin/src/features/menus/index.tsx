'use client';

import { useCallback, useEffect, useState } from 'react';
import { Menu as MenuIcon, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { permissionsApi, type Capability } from '@/api/permissions';
import { menusApi, type MenuItem } from '@/api/menus';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

// 메뉴 관리 (ADR-0037 §H3) — 공통 템플릿. 노출 토글·capability 바인딩·삭제. require 'menu:manage'.
// 메뉴는 cosmetic(권위는 API) — required_capability는 페이지 실제 권한과 일치시킨다.
export function Menus() {
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [caps, setCaps] = useState<Capability[]>([]);

  const load = useCallback(async () => {
    try {
      const [ms, cs] = await Promise.all([
        menusApi.list(),
        permissionsApi.catalog().catch(() => []),
      ]);
      setMenus(ms);
      setCaps(cs);
    } catch {
      toast.error('메뉴를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function patch(m: MenuItem, data: Partial<MenuItem>) {
    try {
      await menusApi.update(m.id, data);
      await load();
    } catch {
      toast.error('수정 실패');
    }
  }

  async function remove(m: MenuItem) {
    if (m.isSystem) {
      toast.error('시스템 메뉴는 삭제할 수 없습니다.');
      return;
    }
    if (!window.confirm(`"${m.title}" 메뉴를 삭제할까요?`)) return;
    try {
      await menusApi.remove(m.id);
      await load();
    } catch {
      toast.error('삭제 실패');
    }
  }

  return (
    <div className='mx-auto w-full max-w-3xl p-6'>
      <div className='mb-6 flex items-center gap-2'>
        <MenuIcon className='size-5' />
        <h1 className='text-xl font-semibold'>메뉴 관리</h1>
      </div>
      <p className='mb-3 text-xs text-muted-foreground'>
        메뉴 노출은 enabled이고 required_capability를 보유한 사용자에게만 보입니다.
        권한의 실제 강제는 API가 수행합니다.
      </p>

      <div className='space-y-2'>
        {menus.map((m) => (
          <div
            key={m.id}
            className='flex items-center gap-2 rounded-lg border bg-card p-3'
            style={{ marginLeft: m.parentId ? 20 : 0 }}
          >
            <div className='min-w-0 flex-1'>
              <div className='flex items-center gap-2'>
                <span className='truncate font-medium'>{m.title}</span>
                {m.isSystem && <Badge variant='secondary'>시스템</Badge>}
                {m.path && <Badge variant='outline'>{m.path}</Badge>}
              </div>
            </div>
            <select
              className='rounded-md border bg-background px-2 py-1 text-xs'
              value={m.requiredCapability ?? ''}
              onChange={(e) =>
                patch(m, { requiredCapability: e.target.value || null })
              }
            >
              <option value=''>게이트 없음</option>
              {caps.map((c) => (
                <option key={c.capability} value={c.capability}>
                  {c.capability}
                </option>
              ))}
            </select>
            <Button
              size='sm'
              variant={m.enabled ? 'secondary' : 'outline'}
              onClick={() => patch(m, { enabled: !m.enabled })}
            >
              {m.enabled ? '노출' : '숨김'}
            </Button>
            {!m.isSystem && (
              <button
                onClick={() => remove(m)}
                className='text-muted-foreground hover:text-destructive'
                aria-label='삭제'
              >
                <Trash2 className='size-4' />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
