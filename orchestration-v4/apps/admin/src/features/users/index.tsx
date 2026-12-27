'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2, Users as UsersIcon } from 'lucide-react';
import { toast } from 'sonner';
import { rolesApi, type Role } from '@/api/roles';
import { usersApi } from '@/api/users';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PasswordInput } from '@/components/password-input';
import { type User } from './data/schema';

// 사용자 관리 + 역할 배정 (ADR-0037 §I2) — 좌우 분할(마스터-디테일), 팝업 없음.
// 왼쪽: 사용자 목록. 오른쪽: 선택 사용자의 프로필·상태·역할 배정(+역할 권한 미리보기).
export function Users() {
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [selected, setSelected] = useState<string | number | 'new' | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const [us, rs] = await Promise.all([usersApi.list(), rolesApi.list().catch(() => [])]);
      setUsers(us);
      setRoles(rs);
    } catch {
      toast.error('사용자 데이터를 불러오지 못했습니다.');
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

  const current = selected && selected !== 'new' ? users.find((u) => u.id === selected) : null;

  return (
    <div className='p-6'>
      <div className='mb-4 flex items-center gap-2'>
        <UsersIcon className='size-5' />
        <h1 className='text-xl font-semibold'>사용자 관리</h1>
      </div>

      <div className='flex h-[calc(100svh-11rem)] overflow-hidden rounded-xl border bg-card'>
        {/* 좌: 사용자 목록 */}
        <div className='flex w-72 shrink-0 flex-col border-r'>
          <div className='space-y-2 border-b p-2'>
            <Button
              size='sm'
              variant={selected === 'new' ? 'secondary' : 'outline'}
              className='w-full'
              onClick={() => setSelected('new')}
            >
              <Plus className='size-4' /> 새 사용자
            </Button>
            <div className='relative'>
              <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='이름·이메일 검색…'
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
                  className={`mb-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-start transition ${
                    selected === u.id ? 'bg-accent' : 'hover:bg-accent/50'
                  }`}
                >
                  <div className='min-w-0 flex-1'>
                    <div className='truncate text-sm font-medium'>{u.username}</div>
                    <div className='truncate text-xs text-muted-foreground'>{u.email}</div>
                  </div>
                  <Badge variant='outline' className='shrink-0'>
                    {roleName(roles, u)}
                  </Badge>
                </button>
              ))}
              {filtered.length === 0 && (
                <p className='py-8 text-center text-xs text-muted-foreground'>사용자가 없습니다.</p>
              )}
            </div>
          </ScrollArea>
        </div>

        {/* 우: 상세/역할 배정 */}
        <div className='min-w-0 flex-1'>
          {selected === null ? (
            <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
              왼쪽에서 사용자를 선택하거나 "새 사용자"를 만드세요.
            </div>
          ) : selected === 'new' ? (
            <NewUserForm
              roles={roles}
              onSaved={async (id) => {
                await load();
                setSelected(id);
              }}
            />
          ) : current ? (
            <UserDetail
              key={String(current.id)}
              user={current}
              roles={roles}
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

function roleName(roles: Role[], u: User): string {
  if (u.roleId) {
    const r = roles.find((x) => x.id === u.roleId);
    if (r) return r.name;
  }
  return u.role?.toLowerCase() ?? '-';
}

function UserDetail({
  user,
  roles,
  onChanged,
  onDeleted,
}: {
  user: User;
  roles: Role[];
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [username, setUsername] = useState(user.username);
  const [email, setEmail] = useState(user.email);
  const [status, setStatus] = useState(user.status);
  const [roleId, setRoleId] = useState<string | null>(user.roleId ?? null);
  const [saving, setSaving] = useState(false);

  const selectedRole = roles.find((r) => r.id === roleId) ?? null;
  const profileDirty =
    username !== user.username || email !== user.email || status !== user.status;
  const roleDirty = roleId !== (user.roleId ?? null);

  async function saveProfile() {
    setSaving(true);
    try {
      await usersApi.update(user.id, { username, email, status });
      toast.success('프로필을 저장했습니다.');
      await onChanged();
    } catch {
      toast.error('프로필 저장 실패(중복 등 확인).');
    } finally {
      setSaving(false);
    }
  }

  async function assignRole() {
    if (!roleId) return;
    setSaving(true);
    try {
      await rolesApi.assign(Number(user.id), roleId);
      toast.success('역할을 배정했습니다.');
      await onChanged();
    } catch {
      toast.error('역할 배정 실패.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm(`"${user.username}" 사용자를 비활성/삭제할까요?`)) return;
    setSaving(true);
    try {
      await usersApi.remove(user.id);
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
      <div className='space-y-6 p-5'>
        {/* 프로필 */}
        <section className='space-y-3'>
          <h2 className='text-sm font-semibold text-muted-foreground'>프로필</h2>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1'>
              <label className='text-xs text-muted-foreground'>아이디</label>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
            <div className='space-y-1'>
              <label className='text-xs text-muted-foreground'>이메일</label>
              <Input value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className='space-y-1'>
              <label className='text-xs text-muted-foreground'>상태</label>
              <select
                className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
                value={status}
                onChange={(e) => setStatus(e.target.value as User['status'])}
              >
                <option value='active'>active</option>
                <option value='inactive'>inactive</option>
              </select>
            </div>
          </div>
          <div className='flex justify-end'>
            <Button size='sm' onClick={saveProfile} disabled={saving || !profileDirty}>
              프로필 저장
            </Button>
          </div>
        </section>

        {/* 역할 배정 */}
        <section className='space-y-3'>
          <h2 className='text-sm font-semibold text-muted-foreground'>역할</h2>
          <div className='space-y-1'>
            {roles.map((r) => (
              <label
                key={r.id}
                className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition ${
                  roleId === r.id ? 'border-primary bg-primary/5' : 'hover:bg-accent'
                }`}
              >
                <input
                  type='radio'
                  name='role'
                  checked={roleId === r.id}
                  onChange={() => setRoleId(r.id)}
                />
                <span className='flex-1'>{r.name}</span>
                {r.isBuiltin && <Badge variant='secondary'>기본</Badge>}
              </label>
            ))}
          </div>

          {/* 선택 역할의 권한 미리보기 */}
          {selectedRole && (
            <div className='rounded-md border border-dashed p-3'>
              <div className='mb-2 text-xs text-muted-foreground'>
                이 역할이 부여하는 권한
              </div>
              {selectedRole.slug === 'sysadmin' ? (
                <Badge>모든 테넌트 권한</Badge>
              ) : (selectedRole.capabilities ?? []).length === 0 ? (
                <span className='text-xs text-muted-foreground'>권한 없음</span>
              ) : (
                <div className='flex flex-wrap gap-1'>
                  {(selectedRole.capabilities ?? []).map((c) => (
                    <Badge key={c} variant='outline'>
                      {c}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className='flex justify-end'>
            <Button size='sm' onClick={assignRole} disabled={saving || !roleDirty || !roleId}>
              역할 배정
            </Button>
          </div>
        </section>

        {/* 위험 */}
        <section className='border-t pt-4'>
          <Button size='sm' variant='ghost' className='text-destructive' onClick={remove} disabled={saving}>
            <Trash2 className='size-4' /> 사용자 삭제
          </Button>
        </section>
      </div>
    </ScrollArea>
  );
}

// 신규 사용자 — builtin 역할로 생성(커스텀 역할은 생성 후 상세에서 배정).
function NewUserForm({
  roles,
  onSaved,
}: {
  roles: Role[];
  onSaved: (id: string | number) => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('USER');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!username.trim() || !email.trim() || password.length < 8) {
      toast.error('아이디·이메일·비밀번호(8자+)를 입력하세요.');
      return;
    }
    setSaving(true);
    try {
      const created = await usersApi.create({
        username: username.trim(),
        email: email.trim(),
        password,
        role,
      });
      toast.success('사용자를 생성했습니다.');
      await onSaved(created.id);
    } catch {
      toast.error('생성 실패(중복 등 확인).');
    } finally {
      setSaving(false);
    }
  }

  const builtin = roles.filter((r) => r.isBuiltin && r.slug !== 'platform_admin');

  return (
    <ScrollArea className='h-full'>
      <div className='max-w-md space-y-4 p-5'>
        <h2 className='text-sm font-semibold text-muted-foreground'>새 사용자</h2>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>아이디</label>
          <Input value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>이메일</label>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>초기 비밀번호 (8자+)</label>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>역할 (기본)</label>
          <select
            className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            {builtin.map((r) => (
              <option key={r.id} value={r.slug.toUpperCase()}>
                {r.name}
              </option>
            ))}
          </select>
          <p className='text-xs text-muted-foreground'>
            커스텀 역할은 생성 후 상세에서 배정하세요.
          </p>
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
