'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Lock,
  Menu as MenuIcon,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { permissionsApi, type Capability } from '@/api/permissions';
import { menusApi, type MenuCreateData, type MenuItem } from '@/api/menus';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MasterDetail } from '@/components/layout/master-detail';
import { ADMIN_ROUTES, routeCap } from '@/lib/admin-routes';
import { ICON_NAMES, menuIcon } from '@/lib/menu-icons';

// 메뉴 관리 (ADR-0037 §H3) — 트리 마스터-디테일. 왼쪽: 메뉴 트리(순서 ▲▼). 오른쪽: 전체 편집기.
// 메뉴는 cosmetic(권위는 API). 경로는 등록 라우트 중 선택(죽은 링크 방지), 내장은 경로·삭제 잠금.
export function Menus() {
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [caps, setCaps] = useState<Capability[]>([]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);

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

  // 트리: parentId null = 최상위, sortOrder 순.
  const tree = useMemo(() => {
    const children = new Map<string | null, MenuItem[]>();
    for (const m of menus) {
      const key = m.parentId ?? null;
      const arr = children.get(key) ?? [];
      arr.push(m);
      children.set(key, arr);
    }
    for (const arr of children.values()) arr.sort((a, b) => a.sortOrder - b.sortOrder);
    return children;
  }, [menus]);

  // 같은 부모 내 순서 이동 — 인접 형제와 sortOrder 스왑.
  async function move(m: MenuItem, dir: -1 | 1) {
    const siblings = tree.get(m.parentId ?? null) ?? [];
    const idx = siblings.findIndex((s) => s.id === m.id);
    const target = siblings[idx + dir];
    if (!target) return;
    try {
      await Promise.all([
        menusApi.update(m.id, { sortOrder: target.sortOrder }),
        menusApi.update(target.id, { sortOrder: m.sortOrder }),
      ]);
      await load();
    } catch {
      toast.error('순서 변경 실패.');
    }
  }

  const current = selected && selected !== 'new' ? menus.find((m) => m.id === selected) : null;

  function renderNodes(parentId: string | null, depth: number): React.ReactNode {
    const nodes = tree.get(parentId) ?? [];
    return nodes.map((m, i) => (
      <div key={m.id}>
        <div
          className={`group/row flex items-center gap-1 rounded-md pr-1 transition ${
            selected === m.id ? 'bg-accent' : 'hover:bg-accent/50'
          }`}
          style={{ paddingLeft: depth * 14 }}
        >
          <button
            onClick={() => setSelected(m.id)}
            className={`flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-start text-sm ${
              m.enabled ? '' : 'opacity-50'
            }`}
          >
            {m.path && <IconPreview name={m.icon} />}
            <span className='truncate'>{m.title}</span>
            {m.isSystem && <Lock className='size-3 shrink-0 text-muted-foreground' />}
            {m.requiredCapability && (
              <span className='shrink-0 text-[10px] text-muted-foreground'>
                {m.requiredCapability}
              </span>
            )}
          </button>
          <span className='flex shrink-0 opacity-0 group-hover/row:opacity-100'>
            <button
              onClick={() => move(m, -1)}
              disabled={i === 0}
              className='p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30'
              aria-label='위로'
            >
              <ChevronUp className='size-4' />
            </button>
            <button
              onClick={() => move(m, 1)}
              disabled={i === nodes.length - 1}
              className='p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30'
              aria-label='아래로'
            >
              <ChevronDown className='size-4' />
            </button>
          </span>
        </div>
        {renderNodes(m.id, depth + 1)}
      </div>
    ));
  }

  return (
    <MasterDetail
      icon={MenuIcon}
      title='메뉴 관리'
      leftWidth='w-80'
      left={
        <>
          <div className='border-b p-2'>
            <Button
              size='sm'
              variant={selected === 'new' ? 'secondary' : 'outline'}
              className='w-full'
              onClick={() => setSelected('new')}
            >
              <Plus className='size-4' /> 새 메뉴
            </Button>
          </div>
          <ScrollArea className='min-h-0 flex-1'>
            <div className='p-2'>{renderNodes(null, 0)}</div>
          </ScrollArea>
          <p className='border-t p-2 text-[11px] text-muted-foreground'>
            흐린 항목=숨김, 🔒=시스템(경로·삭제 잠금). ▲▼로 같은 그룹 내 순서 변경.
          </p>
        </>
      }
      right={
        selected === null ? (
          <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
            왼쪽에서 메뉴를 선택하거나 "새 메뉴"를 만드세요.
          </div>
        ) : selected === 'new' ? (
          <MenuForm
            menus={menus}
            caps={caps}
            onSaved={async (id) => {
              await load();
              setSelected(id);
            }}
          />
        ) : current ? (
          <MenuForm
            key={current.id}
            item={current}
            menus={menus}
            caps={caps}
            onSaved={async (id) => {
              await load();
              setSelected(id);
            }}
            onDeleted={async () => {
              await load();
              setSelected(null);
            }}
          />
        ) : null
      }
    />
  );
}

/* eslint-disable react-hooks/static-components -- menuIcon은 정적 맵에서 안정적 컴포넌트를 반환 */
function IconPreview({ name }: { name?: string | null }) {
  const Icon = menuIcon(name);
  return <Icon className='size-4 shrink-0 text-muted-foreground' />;
}
/* eslint-enable react-hooks/static-components */

function MenuForm({
  item,
  menus,
  caps,
  onSaved,
  onDeleted,
}: {
  item?: MenuItem;
  menus: MenuItem[];
  caps: Capability[];
  onSaved: (id: string) => Promise<void>;
  onDeleted?: () => Promise<void>;
}) {
  const [title, setTitle] = useState(item?.title ?? '');
  const [description, setDescription] = useState<string | null>(item?.description ?? null);
  const [parentId, setParentId] = useState<string | null>(item?.parentId ?? null);
  const [path, setPath] = useState<string | null>(item?.path ?? null);
  const [icon, setIcon] = useState<string | null>(item?.icon ?? null);
  const [requiredCapability, setRequiredCapability] = useState<string | null>(
    item?.requiredCapability ?? null
  );
  const [enabled, setEnabled] = useState(item?.enabled ?? true);
  const [saving, setSaving] = useState(false);

  const isSystem = item?.isSystem ?? false;
  // 부모 후보: 최상위 그룹(경로 없는 최상위 항목) + 자기 자신 제외.
  const parentOptions = menus.filter(
    (m) => m.parentId === null && m.path === null && m.id !== item?.id
  );

  function onPathChange(p: string) {
    const next = p || null;
    setPath(next);
    // 경로 선택 시 권한이 비어 있으면 그 라우트의 권장 capability로 제안.
    if (!requiredCapability && next) {
      const rec = routeCap(next);
      if (rec) setRequiredCapability(rec);
    }
  }

  async function save() {
    if (!title.trim()) {
      toast.error('제목은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      // 신규는 같은 부모 형제의 max sortOrder + 1로 — 맨 뒤에 추가(0 충돌 방지).
      const siblings = menus.filter((m) => (m.parentId ?? null) === parentId && m.id !== item?.id);
      const nextSort =
        item?.sortOrder ??
        (siblings.length ? Math.max(...siblings.map((s) => s.sortOrder)) + 1 : 0);
      const data: MenuCreateData = {
        title: title.trim(),
        description: description?.trim() || null,
        parentId,
        path,
        icon,
        requiredCapability,
        enabled,
        sortOrder: nextSort,
      };
      const saved = item
        ? await menusApi.update(item.id, data)
        : await menusApi.create(data);
      toast.success(item ? '저장했습니다.' : '메뉴를 생성했습니다.');
      await onSaved(saved.id);
    } catch {
      toast.error('저장 실패(시스템 메뉴 경로 변경 등 확인).');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!item || !onDeleted) return;
    if (isSystem) {
      toast.error('시스템 메뉴는 삭제할 수 없습니다.');
      return;
    }
    if (!window.confirm(`"${item.title}" 메뉴를 삭제할까요?`)) return;
    setSaving(true);
    try {
      await menusApi.remove(item.id);
      toast.success('삭제했습니다.');
      await onDeleted();
    } catch {
      toast.error('삭제 실패.');
    } finally {
      setSaving(false);
    }
  }

  const recCap = routeCap(path);

  return (
    <ScrollArea className='h-full'>
      <div className='max-w-lg space-y-4 p-5'>
        <div className='flex items-center gap-2'>
          <h2 className='text-sm font-semibold text-muted-foreground'>
            {item ? '메뉴 편집' : '새 메뉴'}
          </h2>
          {isSystem && (
            <Badge variant='secondary'>
              <Lock className='me-1 size-3' /> 시스템
            </Badge>
          )}
        </div>

        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>제목</label>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>설명</label>
          <Input
            placeholder='메뉴 진입 시 ⓘ 툴팁으로 표시 (선택)'
            value={description ?? ''}
            onChange={(e) => setDescription(e.target.value || null)}
          />
        </div>

        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-1'>
            <label className='text-xs text-muted-foreground'>상위 메뉴</label>
            <select
              className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
              value={parentId ?? ''}
              onChange={(e) => setParentId(e.target.value || null)}
            >
              <option value=''>최상위</option>
              {parentOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
          <div className='space-y-1'>
            <label className='text-xs text-muted-foreground'>경로</label>
            <select
              className='w-full rounded-md border bg-background px-2 py-1.5 text-sm disabled:opacity-60'
              value={path ?? ''}
              onChange={(e) => onPathChange(e.target.value)}
              disabled={isSystem}
            >
              <option value=''>없음 (그룹 헤더)</option>
              {ADMIN_ROUTES.map((r) => (
                <option key={r.path} value={r.path}>
                  {r.label} — {r.path}
                </option>
              ))}
            </select>
          </div>
          <div className='space-y-1'>
            <label className='text-xs text-muted-foreground'>아이콘</label>
            <div className='flex items-center gap-2'>
              <IconPreview name={icon} />
              <select
                className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
                value={icon ?? ''}
                onChange={(e) => setIcon(e.target.value || null)}
              >
                <option value=''>없음</option>
                {ICON_NAMES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className='space-y-1'>
            <label className='text-xs text-muted-foreground'>필요 권한</label>
            <select
              className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
              value={requiredCapability ?? ''}
              onChange={(e) => setRequiredCapability(e.target.value || null)}
            >
              <option value=''>게이트 없음</option>
              {caps.map((c) => (
                <option key={c.capability} value={c.capability}>
                  {c.label} ({c.capability})
                </option>
              ))}
            </select>
            {recCap && recCap !== requiredCapability && (
              <button
                type='button'
                onClick={() => setRequiredCapability(recCap)}
                className='text-[11px] text-primary hover:underline'
              >
                권장: {recCap} 적용
              </button>
            )}
          </div>
        </div>

        <label className='flex items-center gap-2 text-sm'>
          <input
            type='checkbox'
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          노출(enabled)
        </label>

        {/* 미리보기 */}
        <div className='rounded-md border border-dashed p-3'>
          <div className='mb-1 text-xs text-muted-foreground'>미리보기</div>
          <div className='flex items-center gap-2 text-sm'>
            {path && <IconPreview name={icon} />}
            <span className={enabled ? '' : 'line-through opacity-50'}>{title || '(제목)'}</span>
            <span className='text-xs text-muted-foreground'>
              {path ? path : '(그룹 헤더)'}
              {requiredCapability ? ` · ${requiredCapability} 보유자` : ' · 전원'}
            </span>
          </div>
        </div>

        <div className='flex items-center justify-between border-t pt-4'>
          {item && onDeleted && !isSystem ? (
            <Button size='sm' variant='ghost' className='text-destructive' onClick={remove} disabled={saving}>
              <Trash2 className='size-4' /> 삭제
            </Button>
          ) : (
            <span />
          )}
          <Button size='sm' onClick={save} disabled={saving}>
            {item ? '저장' : '생성'}
          </Button>
        </div>
      </div>
    </ScrollArea>
  );
}
