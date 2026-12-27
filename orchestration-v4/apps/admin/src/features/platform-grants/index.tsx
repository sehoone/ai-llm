'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyRound, Plus, Save, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { platformApi, type PlatformGrantInput } from '@/api/platform';
import { tenantsApi, type Tenant } from '@/api/tenants';
import { usersApi } from '@/api/users';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { type User } from '@/features/users/data/schema';

// 교차 테넌트 위임 (ADR-0037 §F3·§I3) — 좌우 분할(마스터-디테일), 팝업 없음.
// 왼쪽: 운영 주체 후보(현재 플랫폼 테넌트 사용자). 오른쪽: 선택 사용자의 (대상 테넌트 × capability).
// require 'tenant:provision'. 자기 자신 범위 확대는 백엔드가 차단.
export function PlatformGrants() {
  const [users, setUsers] = useState<User[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [selected, setSelected] = useState<number | string | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const [us, ts] = await Promise.all([usersApi.list(), tenantsApi.list().catch(() => [])]);
      setUsers(us);
      setTenants(ts);
    } catch {
      toast.error('데이터를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? users.filter(
          (u) => u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
        )
      : users;
  }, [users, query]);

  const current = selected != null ? users.find((u) => u.id === selected) : null;

  return (
    <div className='p-6'>
      <div className='mb-4 flex items-center gap-2'>
        <KeyRound className='size-5' />
        <h1 className='text-xl font-semibold'>교차 테넌트 위임</h1>
      </div>

      <div className='flex h-[calc(100svh-11rem)] overflow-hidden rounded-xl border bg-card'>
        <div className='flex w-72 shrink-0 flex-col border-r'>
          <div className='border-b p-2'>
            <div className='relative'>
              <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='운영 주체 검색…'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <ScrollArea className='min-h-0 flex-1'>
            <div className='p-2'>
              {filtered.map((u) => (
                <button
                  key={String(u.id)}
                  onClick={() => setSelected(u.id)}
                  className={`mb-1 flex w-full flex-col rounded-md px-2 py-2 text-start transition ${
                    selected === u.id ? 'bg-accent' : 'hover:bg-accent/50'
                  }`}
                >
                  <span className='truncate text-sm font-medium'>{u.username}</span>
                  <span className='truncate text-xs text-muted-foreground'>{u.email}</span>
                </button>
              ))}
              {filtered.length === 0 && (
                <p className='py-8 text-center text-xs text-muted-foreground'>사용자가 없습니다.</p>
              )}
            </div>
          </ScrollArea>
          <p className='border-t p-2 text-xs text-muted-foreground'>
            현재 테넌트(플랫폼)의 사용자만 보입니다. 운영 주체는 시스템 테넌트 소속이어야 합니다.
          </p>
        </div>

        <div className='min-w-0 flex-1'>
          {current ? (
            <GrantEditor key={String(current.id)} user={current} tenants={tenants} />
          ) : (
            <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
              왼쪽에서 운영 주체(사용자)를 선택하세요.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function GrantEditor({ user, tenants }: { user: User; tenants: Tenant[] }) {
  const [rows, setRows] = useState<PlatformGrantInput[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const grants = await platformApi.listGrants(Number(user.id));
      setRows(grants.map((g) => ({ tenantScope: g.tenantScope, capability: g.capability })));
    } catch {
      toast.error('위임을 불러오지 못했습니다.');
    } finally {
      setLoaded(true);
    }
  }, [user.id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  function addRow() {
    setRows((p) => [...p, { tenantScope: '*', capability: '*' }]);
  }
  function updateRow(i: number, patch: Partial<PlatformGrantInput>) {
    setRows((p) => p.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }
  function removeRow(i: number) {
    setRows((p) => p.filter((_, idx) => idx !== i));
  }

  async function save() {
    setSaving(true);
    try {
      await platformApi.setGrants(Number(user.id), rows);
      toast.success('교차 위임을 저장했습니다.');
    } catch {
      toast.error('저장 실패(자기 자신·권한 확인).');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='flex h-full flex-col'>
      <div className='flex items-center gap-2 border-b p-3'>
        <div className='min-w-0 flex-1'>
          <div className='truncate text-sm font-medium'>{user.username}</div>
          <div className='truncate text-xs text-muted-foreground'>{user.email}</div>
        </div>
        <Button variant='outline' size='sm' onClick={addRow}>
          <Plus className='size-4' /> 행 추가
        </Button>
        <Button size='sm' onClick={save} disabled={saving || !loaded}>
          <Save className='size-4' /> 저장
        </Button>
      </div>

      <ScrollArea className='min-h-0 flex-1'>
        <div className='space-y-2 p-3'>
          {rows.map((r, i) => (
            <div key={i} className='flex items-center gap-2 rounded-lg border p-2'>
              <select
                className='rounded-md border bg-background px-2 py-1.5 text-sm'
                value={r.tenantScope}
                onChange={(e) => updateRow(i, { tenantScope: e.target.value })}
              >
                <option value='*'>전체 테넌트 (*)</option>
                {tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <Input
                className='flex-1'
                placeholder="capability ('*' 또는 user:manage 등)"
                value={r.capability}
                onChange={(e) => updateRow(i, { capability: e.target.value })}
              />
              <button
                onClick={() => removeRow(i)}
                className='text-muted-foreground hover:text-destructive'
                aria-label='행 삭제'
              >
                <Trash2 className='size-4' />
              </button>
            </div>
          ))}
          {loaded && rows.length === 0 && (
            <p className='py-10 text-center text-sm text-muted-foreground'>
              위임이 없습니다. "행 추가"로 (대상 테넌트 × capability)를 부여하세요.
            </p>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
