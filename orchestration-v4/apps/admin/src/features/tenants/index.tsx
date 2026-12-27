'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { tenantsApi, type Tenant } from '@/api/tenants';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PasswordInput } from '@/components/password-input';

// 테넌트(회사) 관리 (ADR-0037 §A6) — 좌우 분할(마스터-디테일), 팝업 없음. 플랫폼 전용.
export function Tenants() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      setTenants(await tenantsApi.list());
    } catch {
      toast.error('테넌트를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? tenants.filter((t) => t.name.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q))
      : tenants;
  }, [tenants, query]);

  const current = selected && selected !== 'new' ? tenants.find((t) => t.id === selected) : null;

  return (
    <div className='p-6'>
      <div className='mb-4 flex items-center gap-2'>
        <Building2 className='size-5' />
        <h1 className='text-xl font-semibold'>테넌트 (회사)</h1>
      </div>

      <div className='flex h-[calc(100svh-11rem)] overflow-hidden rounded-xl border bg-card'>
        <div className='flex w-72 shrink-0 flex-col border-r'>
          <div className='space-y-2 border-b p-2'>
            <Button
              size='sm'
              variant={selected === 'new' ? 'secondary' : 'outline'}
              className='w-full'
              onClick={() => setSelected('new')}
            >
              <Plus className='size-4' /> 새 테넌트
            </Button>
            <div className='relative'>
              <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='이름·슬러그 검색…'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <ScrollArea className='min-h-0 flex-1'>
            <div className='p-2'>
              {filtered.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setSelected(t.id)}
                  className={`mb-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-start transition ${
                    selected === t.id ? 'bg-accent' : 'hover:bg-accent/50'
                  }`}
                >
                  <div className='min-w-0 flex-1'>
                    <div className='truncate text-sm font-medium'>{t.name}</div>
                    <code className='truncate text-xs text-muted-foreground'>{t.slug}</code>
                  </div>
                  <Badge
                    variant={t.status === 'active' ? 'secondary' : 'destructive'}
                    className='shrink-0'
                  >
                    {t.status}
                  </Badge>
                </button>
              ))}
              {filtered.length === 0 && (
                <p className='py-8 text-center text-xs text-muted-foreground'>테넌트가 없습니다.</p>
              )}
            </div>
          </ScrollArea>
        </div>

        <div className='min-w-0 flex-1'>
          {selected === null ? (
            <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
              왼쪽에서 테넌트를 선택하거나 "새 테넌트"를 만드세요.
            </div>
          ) : selected === 'new' ? (
            <NewTenantForm
              onSaved={async (id) => {
                await load();
                setSelected(id);
              }}
            />
          ) : current ? (
            <TenantDetail
              key={current.id}
              tenant={current}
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

function TenantDetail({
  tenant,
  onChanged,
  onDeleted,
}: {
  tenant: Tenant;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [name, setName] = useState(tenant.name);
  const [status, setStatus] = useState(tenant.status);
  const [saving, setSaving] = useState(false);
  const dirty = name !== tenant.name || status !== tenant.status;

  async function save() {
    setSaving(true);
    try {
      await tenantsApi.update(tenant.id, { name: name.trim(), status });
      toast.success('저장했습니다.');
      await onChanged();
    } catch {
      toast.error('저장 실패.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm(`"${tenant.name}" 테넌트를 삭제할까요? (소프트 삭제 — 유예 후 영구 삭제)`))
      return;
    setSaving(true);
    try {
      await tenantsApi.remove(tenant.id);
      toast.success('삭제했습니다.');
      await onDeleted();
    } catch {
      toast.error('삭제 실패(시스템 테넌트는 삭제 불가).');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea className='h-full'>
      <div className='max-w-lg space-y-6 p-5'>
        <section className='space-y-3'>
          <div className='flex items-center gap-2'>
            <code className='rounded bg-muted px-2 py-1 text-sm'>{tenant.slug}</code>
            <Badge variant={tenant.status === 'active' ? 'secondary' : 'destructive'}>
              {tenant.status}
            </Badge>
          </div>
          <div className='space-y-1'>
            <label className='text-xs text-muted-foreground'>회사명</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className='space-y-1'>
            <label className='text-xs text-muted-foreground'>상태</label>
            <select
              className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value='active'>active</option>
              <option value='suspended'>suspended (로그인·API 차단)</option>
            </select>
          </div>
          <div className='flex justify-end'>
            <Button size='sm' onClick={save} disabled={saving || !dirty}>
              저장
            </Button>
          </div>
        </section>

        <ProvisionSection tenantId={tenant.id} />

        <section className='border-t pt-4'>
          <Button
            size='sm'
            variant='ghost'
            className='text-destructive'
            onClick={remove}
            disabled={saving}
          >
            <Trash2 className='size-4' /> 테넌트 삭제
          </Button>
        </section>
      </div>
    </ScrollArea>
  );
}

function ProvisionSection({ tenantId }: { tenantId: string }) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!username.trim() || !email.trim() || password.length < 8) {
      toast.error('아이디·이메일·비밀번호(8자+)를 입력하세요.');
      return;
    }
    setSaving(true);
    try {
      await tenantsApi.provisionAdmin(tenantId, {
        username: username.trim(),
        email: email.trim(),
        password,
      });
      toast.success('초기 관리자를 생성했습니다.');
      setUsername('');
      setEmail('');
      setPassword('');
    } catch {
      toast.error('생성 실패(중복 확인).');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className='space-y-3 rounded-md border border-dashed p-4'>
      <h2 className='text-sm font-semibold text-muted-foreground'>초기 SYSADMIN 프로비저닝</h2>
      <div className='grid gap-2 sm:grid-cols-2'>
        <Input placeholder='아이디' value={username} onChange={(e) => setUsername(e.target.value)} />
        <Input placeholder='이메일' value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <PasswordInput
        placeholder='초기 비밀번호 (8자+)'
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <div className='flex justify-end'>
        <Button size='sm' variant='outline' onClick={save} disabled={saving}>
          관리자 생성
        </Button>
      </div>
    </section>
  );
}

function NewTenantForm({ onSaved }: { onSaved: (id: string) => Promise<void> }) {
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!slug.trim() || !name.trim()) {
      toast.error('슬러그와 이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const created = await tenantsApi.create({ slug: slug.trim(), name: name.trim() });
      toast.success('테넌트를 생성했습니다.');
      await onSaved(created.id);
    } catch {
      toast.error('생성 실패(슬러그 형식/중복 확인).');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea className='h-full'>
      <div className='max-w-md space-y-4 p-5'>
        <h2 className='text-sm font-semibold text-muted-foreground'>새 테넌트</h2>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>슬러그 (소문자·숫자·하이픈)</label>
          <Input value={slug} onChange={(e) => setSlug(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>회사명</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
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
