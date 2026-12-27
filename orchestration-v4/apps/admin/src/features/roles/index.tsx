'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Plus, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { permissionsApi, type Capability } from '@/api/permissions';
import { rolesApi, type Role } from '@/api/roles';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';

// 역할·권한 (ADR-0037 §B·§I1) — 좌우 분할(마스터-디테일). 팝업 없음.
// 왼쪽: 역할 목록. 오른쪽: 선택 역할의 capability 매트릭스(검색·그룹접기·카운트·전체선택).
const LOCKED = new Set(['sysadmin', 'user', 'platform_admin']);
const GROUP_LABELS: Record<string, string> = {
  user: '사용자',
  access: '사용자·접근',
  assistant: '어시스턴트',
  rag: '지식',
  connector: '커넥터',
  llm: 'LLM 리소스',
  skill: '스킬',
  plugin: '플러그인',
  workflow: '워크플로우',
  meeting: '회의록',
  custom: '커스텀',
};

export function Roles() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [catalog, setCatalog] = useState<Capability[]>([]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);

  const load = useCallback(async () => {
    try {
      const [rs, cs] = await Promise.all([rolesApi.list(), permissionsApi.catalog()]);
      setRoles(rs);
      setCatalog(cs.filter((c) => c.scope === 'tenant'));
    } catch {
      toast.error('역할 데이터를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function remove(r: Role) {
    if (!window.confirm(`"${r.name}" 역할을 삭제할까요? 배정 사용자는 기본 역할로 강등됩니다.`))
      return;
    try {
      await rolesApi.remove(r.id);
      if (selected === r.id) setSelected(null);
      await load();
    } catch {
      toast.error('삭제에 실패했습니다(builtin 역할은 삭제 불가).');
    }
  }

  const current = selected && selected !== 'new' ? roles.find((r) => r.id === selected) : null;

  return (
    <div className='p-6'>
      <div className='mb-4 flex items-center gap-2'>
        <ShieldCheck className='size-5' />
        <h1 className='text-xl font-semibold'>역할 · 권한</h1>
      </div>

      <div className='flex h-[calc(100svh-11rem)] overflow-hidden rounded-xl border bg-card'>
        {/* 좌: 역할 목록 */}
        <div className='flex w-64 shrink-0 flex-col border-r'>
          <div className='border-b p-2'>
            <Button
              size='sm'
              variant={selected === 'new' ? 'secondary' : 'outline'}
              className='w-full'
              onClick={() => setSelected('new')}
            >
              <Plus className='size-4' /> 새 역할
            </Button>
          </div>
          <ScrollArea className='min-h-0 flex-1'>
            <div className='p-2'>
              {roles.map((r) => (
                <div
                  key={r.id}
                  className={`group/row mb-1 flex items-center gap-1 rounded-md pr-1 text-sm transition ${
                    selected === r.id ? 'bg-accent' : 'hover:bg-accent/50'
                  }`}
                >
                  <button
                    onClick={() => setSelected(r.id)}
                    className={`min-w-0 flex-1 truncate px-2 py-2 text-start ${
                      selected === r.id ? 'font-medium' : ''
                    }`}
                  >
                    {r.name}
                  </button>
                  {r.isBuiltin ? (
                    <Badge variant='secondary' className='shrink-0'>
                      기본
                    </Badge>
                  ) : (
                    <button
                      onClick={() => remove(r)}
                      aria-label='삭제'
                      className='shrink-0 p-1 text-muted-foreground opacity-0 transition hover:text-destructive group-hover/row:opacity-100'
                    >
                      <Trash2 className='size-4' />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </ScrollArea>
        </div>

        {/* 우: 편집기 */}
        <div className='min-w-0 flex-1'>
          {selected === null ? (
            <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
              왼쪽에서 역할을 선택하거나 "새 역할"을 만드세요.
            </div>
          ) : (
            <RoleEditor
              key={selected}
              role={current ?? null}
              catalog={catalog}
              onSaved={async (savedId) => {
                await load();
                setSelected(savedId ?? null);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function RoleEditor({
  role,
  catalog,
  onSaved,
}: {
  role: Role | null;
  catalog: Capability[];
  onSaved: (savedId: string | null) => Promise<void>;
}) {
  const [name, setName] = useState(role?.name ?? '');
  const [caps, setCaps] = useState<Set<string>>(new Set(role?.capabilities ?? []));
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const locked = !!role && LOCKED.has(role.slug);
  const initial = useMemo(() => new Set(role?.capabilities ?? []), [role]);
  const allCodes = useMemo(() => catalog.map((c) => c.capability), [catalog]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? catalog.filter(
          (c) => c.label.toLowerCase().includes(q) || c.capability.toLowerCase().includes(q)
        )
      : catalog;
  }, [catalog, query]);

  const groups = useMemo(() => {
    const m = new Map<string, Capability[]>();
    for (const c of filtered) {
      const arr = m.get(c.group) ?? [];
      arr.push(c);
      m.set(c.group, arr);
    }
    return Array.from(m.entries());
  }, [filtered]);

  const added = [...caps].filter((c) => !initial.has(c)).length;
  const removed = [...initial].filter((c) => !caps.has(c)).length;
  const dirty = added > 0 || removed > 0 || name !== (role?.name ?? '');

  function setMany(codes: string[], on: boolean) {
    setCaps((prev) => {
      const next = new Set(prev);
      for (const c of codes) {
        if (on) next.add(c);
        else next.delete(c);
      }
      return next;
    });
  }

  async function save() {
    if (!name.trim()) {
      toast.error('이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      if (role) {
        await rolesApi.update(role.id, {
          name: name.trim(),
          capabilities: locked ? undefined : [...caps],
        });
        toast.success('수정했습니다.');
        await onSaved(role.id);
      } else {
        const created = await rolesApi.create({ name: name.trim(), capabilities: [...caps] });
        toast.success('역할을 생성했습니다.');
        await onSaved(created.id);
      }
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='flex h-full flex-col'>
      {/* 헤더: 이름 + 저장 */}
      <div className='flex items-center gap-2 border-b p-3'>
        <Input
          placeholder='역할 이름'
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={!!role?.isBuiltin}
          className='max-w-xs'
        />
        <span className='ms-auto text-xs text-muted-foreground'>
          {dirty ? (
            <>
              변경 <span className='text-primary'>+{added}</span> /{' '}
              <span className='text-destructive'>−{removed}</span>
            </>
          ) : (
            '변경 없음'
          )}
        </span>
        <Button size='sm' onClick={save} disabled={saving || !dirty}>
          저장
        </Button>
      </div>

      {locked ? (
        <div className='flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground'>
          이 기본 역할의 권한은 고정되어 변경할 수 없습니다.
          {role?.slug === 'sysadmin' && ' (모든 테넌트 권한 보유)'}
          {role?.slug === 'user' && ' (관리 권한 없음)'}
        </div>
      ) : (
        <>
          <div className='flex items-center gap-2 border-b p-3'>
            <div className='relative flex-1'>
              <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='권한 검색…'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Button variant='outline' size='sm' onClick={() => setMany(allCodes, true)}>
              전체 선택
            </Button>
            <Button variant='outline' size='sm' onClick={() => setMany(allCodes, false)}>
              전체 해제
            </Button>
          </div>

          <ScrollArea className='min-h-0 flex-1'>
            <div className='space-y-1 p-3'>
              {groups.map(([group, items]) => {
                const codes = items.map((c) => c.capability);
                const selectedN = codes.filter((c) => caps.has(c)).length;
                const groupState =
                  selectedN === 0 ? false : selectedN === codes.length ? true : 'indeterminate';
                return (
                  <Collapsible key={group} defaultOpen>
                    <div className='flex items-center gap-2 rounded-md px-1 py-1.5'>
                      <Checkbox
                        checked={groupState}
                        onCheckedChange={(v) => setMany(codes, v === true)}
                        aria-label={`${group} 전체`}
                      />
                      <CollapsibleTrigger className='flex flex-1 items-center gap-1 text-start'>
                        <ChevronDown className='size-4 text-muted-foreground' />
                        <span className='text-sm font-medium'>
                          {GROUP_LABELS[group] ?? group}
                          <span className='ml-1 text-xs text-muted-foreground'>({group})</span>
                        </span>
                      </CollapsibleTrigger>
                      <Badge variant='outline'>
                        {selectedN}/{codes.length}
                      </Badge>
                    </div>
                    <CollapsibleContent className='space-y-0.5 pb-1 pl-7'>
                      {items.map((c) => (
                        <label
                          key={c.capability}
                          className='flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent'
                        >
                          <Checkbox
                            checked={caps.has(c.capability)}
                            onCheckedChange={(v) => setMany([c.capability], v === true)}
                          />
                          <span className='flex-1 text-sm'>{c.label}</span>
                          <code className='text-xs text-muted-foreground'>{c.capability}</code>
                        </label>
                      ))}
                    </CollapsibleContent>
                  </Collapsible>
                );
              })}
              {groups.length === 0 && (
                <p className='py-10 text-center text-sm text-muted-foreground'>
                  검색 결과가 없습니다.
                </p>
              )}
            </div>
          </ScrollArea>
        </>
      )}
    </div>
  );
}
