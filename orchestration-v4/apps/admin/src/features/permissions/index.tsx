'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyRound, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  permissionsApi,
  type Permission,
  type PermissionCreateData,
} from '@/api/permissions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';

// 동적 권한 카탈로그 관리 (ADR-0037 §B1 개정) — 좌우 분할(마스터-디테일), 팝업 없음.
// 왼쪽: 권한 목록(검색). 오른쪽: 선택 권한 편집 / 새 권한. 내장(is_system)은 읽기 전용.
export function Permissions() {
  const [perms, setPerms] = useState<Permission[]>([]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      setPerms(await permissionsApi.list());
    } catch {
      toast.error('권한 목록을 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = q
      ? perms.filter(
          (p) => p.code.toLowerCase().includes(q) || p.label.toLowerCase().includes(q)
        )
      : perms;
    // 커스텀 먼저, 그 다음 내장 / scope·code 순.
    return [...rows].sort(
      (a, b) =>
        Number(a.isSystem) - Number(b.isSystem) ||
        a.scope.localeCompare(b.scope) ||
        a.code.localeCompare(b.code)
    );
  }, [perms, query]);

  const current = selected && selected !== 'new' ? perms.find((p) => p.code === selected) : null;

  return (
    <div className='p-6'>
      <div className='mb-4 flex items-center gap-2'>
        <KeyRound className='size-5' />
        <h1 className='text-xl font-semibold'>권한 카탈로그</h1>
      </div>

      <div className='flex h-[calc(100svh-11rem)] overflow-hidden rounded-xl border bg-card'>
        {/* 좌: 권한 목록 */}
        <div className='flex w-80 shrink-0 flex-col border-r'>
          <div className='space-y-2 border-b p-2'>
            <Button
              size='sm'
              variant={selected === 'new' ? 'secondary' : 'outline'}
              className='w-full'
              onClick={() => setSelected('new')}
            >
              <Plus className='size-4' /> 새 권한
            </Button>
            <div className='relative'>
              <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='코드·라벨 검색…'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <ScrollArea className='min-h-0 flex-1'>
            <div className='p-2'>
              {filtered.map((p) => (
                <button
                  key={p.code}
                  onClick={() => setSelected(p.code)}
                  className={`mb-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-start transition ${
                    selected === p.code ? 'bg-accent' : 'hover:bg-accent/50'
                  }`}
                >
                  <div className='min-w-0 flex-1'>
                    <div className='truncate text-sm font-medium'>{p.label}</div>
                    <code className='truncate text-xs text-muted-foreground'>{p.code}</code>
                  </div>
                  {p.isSystem ? (
                    <Badge variant='secondary' className='shrink-0'>
                      내장
                    </Badge>
                  ) : (
                    <Badge variant='outline' className='shrink-0'>
                      {p.scope}
                    </Badge>
                  )}
                </button>
              ))}
              {filtered.length === 0 && (
                <p className='py-8 text-center text-xs text-muted-foreground'>권한이 없습니다.</p>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* 우: 상세 / 새 권한 */}
        <div className='min-w-0 flex-1'>
          {selected === null ? (
            <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
              왼쪽에서 권한을 선택하거나 "새 권한"을 만드세요.
            </div>
          ) : selected === 'new' ? (
            <NewPermissionForm
              onSaved={async (code) => {
                await load();
                setSelected(code);
              }}
            />
          ) : current ? (
            <PermissionDetail
              key={current.code}
              perm={current}
              onChanged={load}
              onDeleted={async () => {
                await load();
                setSelected(null);
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PermissionDetail({
  perm,
  onChanged,
  onDeleted,
}: {
  perm: Permission;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [label, setLabel] = useState(perm.label);
  const [description, setDescription] = useState(perm.description ?? '');
  const [domainGroup, setDomainGroup] = useState(perm.domainGroup);
  const [saving, setSaving] = useState(false);

  const readonly = perm.isSystem;
  const dirty =
    label !== perm.label ||
    description !== (perm.description ?? '') ||
    domainGroup !== perm.domainGroup;

  async function save() {
    setSaving(true);
    try {
      await permissionsApi.update(perm.code, {
        label: label.trim(),
        description: description.trim() || null,
        domainGroup: domainGroup.trim() || 'custom',
      });
      toast.success('저장했습니다.');
      await onChanged();
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm(`"${perm.code}" 권한을 삭제할까요? 역할에서도 제거됩니다.`)) return;
    setSaving(true);
    try {
      await permissionsApi.remove(perm.code);
      toast.success('삭제했습니다.');
      await onDeleted();
    } catch {
      toast.error('삭제 실패.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea className='h-full'>
      <div className='max-w-lg space-y-4 p-5'>
        <div className='flex items-center gap-2'>
          <code className='rounded bg-muted px-2 py-1 text-sm'>{perm.code}</code>
          <Badge variant='outline'>{perm.scope}</Badge>
          {perm.isSystem && <Badge variant='secondary'>내장</Badge>}
        </div>

        {readonly && (
          <p className='rounded-md border border-dashed p-3 text-xs text-muted-foreground'>
            내장 권한은 코드가 참조하므로 수정·삭제할 수 없습니다. 라벨/설명도 코드에서 관리됩니다.
          </p>
        )}

        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>라벨</label>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} disabled={readonly} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>그룹(UI 분류)</label>
          <Input
            value={domainGroup}
            onChange={(e) => setDomainGroup(e.target.value)}
            disabled={readonly}
          />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>설명 (선택)</label>
          <Textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={readonly}
          />
        </div>

        {!readonly && (
          <>
            <div className='flex justify-end'>
              <Button size='sm' onClick={save} disabled={saving || !dirty}>
                저장
              </Button>
            </div>
            <div className='border-t pt-4'>
              <Button
                size='sm'
                variant='ghost'
                className='text-destructive'
                onClick={remove}
                disabled={saving}
              >
                <Trash2 className='size-4' /> 권한 삭제
              </Button>
            </div>
          </>
        )}
      </div>
    </ScrollArea>
  );
}

function NewPermissionForm({ onSaved }: { onSaved: (code: string) => Promise<void> }) {
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [domainGroup, setDomainGroup] = useState('custom');
  const [scope, setScope] = useState<'tenant' | 'platform'>('tenant');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!code.trim() || !label.trim()) {
      toast.error('코드와 라벨은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const payload: PermissionCreateData = {
        code: code.trim(),
        label: label.trim(),
        domainGroup: domainGroup.trim() || 'custom',
        scope,
        sortOrder: 0,
      };
      if (description.trim()) payload.description = description.trim();
      const created = await permissionsApi.create(payload);
      toast.success('권한을 생성했습니다.');
      await onSaved(created.code);
    } catch {
      toast.error('생성 실패(코드 형식 `도메인:동작` 또는 중복 확인).');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea className='h-full'>
      <div className='max-w-lg space-y-4 p-5'>
        <h2 className='text-sm font-semibold text-muted-foreground'>새 권한</h2>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>코드 (예: report:manage)</label>
          <Input value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>라벨 (예: 리포트 관리)</label>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div className='flex gap-2'>
          <div className='flex-1 space-y-1'>
            <label className='text-xs text-muted-foreground'>그룹</label>
            <Input value={domainGroup} onChange={(e) => setDomainGroup(e.target.value)} />
          </div>
          <div className='space-y-1'>
            <label className='text-xs text-muted-foreground'>스코프</label>
            <select
              className='rounded-md border bg-background px-2 py-1.5 text-sm'
              value={scope}
              onChange={(e) => setScope(e.target.value as 'tenant' | 'platform')}
            >
              <option value='tenant'>tenant</option>
              <option value='platform'>platform</option>
            </select>
          </div>
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>설명 (선택)</label>
          <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className='flex justify-end'>
          <Button size='sm' onClick={save} disabled={saving}>
            생성
          </Button>
        </div>
      </div>
    </ScrollArea>
  );
}
