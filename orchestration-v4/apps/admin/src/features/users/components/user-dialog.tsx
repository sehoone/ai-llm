'use client';

import { useState } from 'react';
import axios from 'axios';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { rolesApi, type Role } from '@/api/roles';
import { usersApi } from '@/api/users';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/password-input';
import { type User } from '../data/schema';

// 백엔드 ApiResponse 에러의 구체 사유(중복 등)를 꺼낸다.
function errDetail(e: unknown): string | null {
  if (axios.isAxiosError(e)) {
    const d = e.response?.data as { message?: string; detail?: string } | undefined;
    return d?.message ?? d?.detail ?? null;
  }
  return null;
}

// 사용자 생성/편집 다이얼로그 (ADR-0037 §I2) — 테넌트 화면과 동형(팝업).
// user=null → 생성, 있으면 편집(프로필·역할 배정·삭제).
export function UserDialog({
  open,
  user,
  roles,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  user: User | null;
  roles: Role[];
  onClose: () => void;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{user ? '사용자 편집' : '새 사용자'}</DialogTitle>
        </DialogHeader>
        {/* key로 열 때마다 폼 상태 초기화(생성↔편집·대상 전환) */}
        {user ? (
          <EditUserForm
            key={String(user.id)}
            user={user}
            roles={roles}
            onSaved={onSaved}
            onDeleted={onDeleted}
          />
        ) : (
          <NewUserForm key='new' roles={roles} onSaved={onSaved} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditUserForm({
  user,
  roles,
  onSaved,
  onDeleted,
}: {
  user: User;
  roles: Role[];
  onSaved: () => void;
  onDeleted: () => void;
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
      onSaved();
    } catch (e) {
      toast.error(errDetail(e) ?? '프로필 저장 실패(중복 등 확인).');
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
      onSaved();
    } catch (e) {
      toast.error(errDetail(e) ?? '역할 배정 실패.');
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
      onDeleted();
    } catch (e) {
      toast.error(errDetail(e) ?? '삭제 실패.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='space-y-6'>
      {/* 프로필 */}
      <section className='space-y-3'>
        <h2 className='text-sm font-semibold text-muted-foreground'>프로필</h2>
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-1'>
            <Label htmlFor='u-name'>아이디</Label>
            <Input
              id='u-name'
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='u-email'>이메일</Label>
            <Input
              id='u-email'
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='u-status'>상태</Label>
            <select
              id='u-status'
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
          <Button
            size='sm'
            onClick={assignRole}
            disabled={saving || !roleDirty || !roleId}
          >
            역할 배정
          </Button>
        </div>
      </section>

      {/* 위험 */}
      <section className='border-t pt-3'>
        <Button
          size='sm'
          variant='ghost'
          className='text-destructive'
          onClick={remove}
          disabled={saving}
        >
          <Trash2 className='size-4' /> 사용자 삭제
        </Button>
      </section>
    </div>
  );
}

// 신규 사용자 — builtin 역할로 생성(커스텀 역할은 생성 후 편집에서 배정).
function NewUserForm({ roles, onSaved }: { roles: Role[]; onSaved: () => void }) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('USER');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    if (!username.trim() || !email.trim() || password.length < 8) {
      setError('아이디·이메일·비밀번호(8자+)를 입력하세요.');
      return;
    }
    setSaving(true);
    try {
      await usersApi.create({
        username: username.trim(),
        email: email.trim(),
        password,
        role,
      });
      toast.success('사용자를 생성했습니다.');
      onSaved();
    } catch (e) {
      setError(errDetail(e) ?? '생성 실패(중복 등 확인).');
    } finally {
      setSaving(false);
    }
  }

  const builtin = roles.filter((r) => r.isBuiltin && r.slug !== 'platform_admin');

  return (
    <div className='space-y-4'>
      <div className='space-y-1'>
        <Label htmlFor='nu-name'>아이디</Label>
        <Input
          id='nu-name'
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </div>
      <div className='space-y-1'>
        <Label htmlFor='nu-email'>이메일</Label>
        <Input
          id='nu-email'
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className='space-y-1'>
        <Label htmlFor='nu-pw'>초기 비밀번호 (8자+)</Label>
        <PasswordInput
          id='nu-pw'
          autoComplete='new-password'
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <div className='space-y-1'>
        <Label htmlFor='nu-role'>역할 (기본)</Label>
        <select
          id='nu-role'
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
          커스텀 역할은 생성 후 편집에서 배정하세요.
        </p>
      </div>

      {error && <p className='text-sm text-destructive'>{error}</p>}

      <div className='flex justify-end'>
        <Button size='sm' onClick={save} disabled={saving}>
          생성
        </Button>
      </div>
    </div>
  );
}
