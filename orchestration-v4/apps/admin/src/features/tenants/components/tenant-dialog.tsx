'use client';

import { useState } from 'react';
import axios from 'axios';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { tenantsApi, type Tenant } from '@/api/tenants';

// 백엔드 ApiResponse 에러의 구체 사유(detail)를 꺼낸다 — 중복/예약어/형식 등을 그대로 보여주기 위함.
function errDetail(e: unknown): string | null {
  if (axios.isAxiosError(e)) {
    const d = e.response?.data as { message?: string; detail?: string } | undefined;
    return d?.message ?? d?.detail ?? null;
  }
  return null;
}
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

// 테넌트 생성/편집 다이얼로그 (ADR-0037 §A6). tenant=null → 생성, 있으면 편집(+초기 관리자·삭제).
export function TenantDialog({
  open,
  tenant,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  tenant: Tenant | null;
  onClose: () => void;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle>{tenant ? '테넌트 편집' : '새 테넌트'}</DialogTitle>
        </DialogHeader>
        {/* key로 열 때마다 폼 상태 초기화(생성↔편집·대상 전환) */}
        <TenantForm
          key={tenant?.id ?? 'new'}
          tenant={tenant}
          onSaved={onSaved}
          onDeleted={onDeleted}
        />
      </DialogContent>
    </Dialog>
  );
}

function TenantForm({
  tenant,
  onSaved,
  onDeleted,
}: {
  tenant: Tenant | null;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  const isEdit = tenant !== null;
  const [name, setName] = useState(tenant?.name ?? '');
  const [path, setPath] = useState(tenant?.path ?? '');
  const [status, setStatus] = useState(tenant?.status ?? 'active');
  const [saving, setSaving] = useState(false);
  // 저장 실패 사유(중복 필드 등)를 폼 상단에 표시 + 해당 입력칸을 빨간색(aria-invalid)으로.
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<
    'name' | 'path' | 'adminUser' | 'adminEmail' | 'adminPw' | null
  >(null);
  const clearErr = () => {
    if (error || errorField) {
      setError(null);
      setErrorField(null);
    }
  };
  // 생성 시 함께 만들 초기 SYSADMIN(선택). 하나라도 입력하면 셋 다 필수.
  const [adminUser, setAdminUser] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPw, setAdminPw] = useState('');

  async function save() {
    setError(null);
    setErrorField(null);
    if (!name.trim()) {
      setError('회사명은 필수입니다.');
      setErrorField('name');
      return;
    }
    const wantsAdmin = !isEdit && (adminUser || adminEmail || adminPw);
    if (wantsAdmin && (!adminUser.trim() || !adminEmail.trim() || adminPw.length < 8)) {
      setError('초기 관리자는 아이디·이메일·비밀번호(8자+)를 모두 입력하세요.');
      setErrorField(
        !adminUser.trim() ? 'adminUser' : !adminEmail.trim() ? 'adminEmail' : 'adminPw'
      );
      return;
    }
    setSaving(true);
    try {
      if (isEdit) {
        // path: 빈 문자열이면 주소 해제(백엔드 NULL). slug는 자동(비노출).
        try {
          await tenantsApi.update(tenant.id, {
            name: name.trim(),
            status,
            path: path.trim(),
          });
        } catch (e) {
          // 편집에서 변경 가능한 필드는 사실상 path(주소)뿐 → 주소 칸 강조.
          setError(errDetail(e) ?? '저장에 실패했습니다.');
          setErrorField('path');
          return;
        }
      } else {
        let created: Tenant;
        try {
          created = await tenantsApi.create({
            name: name.trim(),
            path: path.trim() || undefined,
          });
        } catch (e) {
          // 테넌트 자체 생성 실패(주소 중복·예약어·형식 등) — 사유 + 주소 칸 강조.
          setError(errDetail(e) ?? '테넌트 생성에 실패했습니다.');
          setErrorField('path');
          return;
        }
        // 테넌트는 생성됨. 초기 관리자 프로비저닝 실패는 별도로 안내(테넌트는 남는다).
        if (wantsAdmin) {
          try {
            await tenantsApi.provisionAdmin(created.id, {
              username: adminUser.trim(),
              email: adminEmail.trim(),
              password: adminPw,
            });
          } catch (e) {
            const why = errDetail(e) ?? '초기 관리자 생성에 실패했습니다.';
            toast.error(
              `테넌트는 생성됐지만 초기 관리자 생성 실패: ${why} 편집에서 다시 시도하세요.`
            );
            onSaved();
            return;
          }
        }
      }
      toast.success('저장했습니다.');
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!tenant) return;
    if (
      !window.confirm(
        `"${tenant.name}" 테넌트를 삭제할까요? (소프트 삭제 — 유예 후 영구 삭제)`
      )
    )
      return;
    setSaving(true);
    try {
      await tenantsApi.remove(tenant.id);
      toast.success('삭제했습니다.');
      onDeleted();
    } catch {
      toast.error('삭제 실패(시스템 테넌트는 삭제 불가).');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='space-y-4'>
      {isEdit && (
        <div className='flex items-center gap-2'>
          <Badge
            variant={tenant.status === 'active' ? 'secondary' : 'destructive'}
          >
            {tenant.status}
          </Badge>
          {tenant.path && (
            <code className='rounded bg-muted px-1.5 py-0.5 text-xs'>
              /t/{tenant.path}
            </code>
          )}
        </div>
      )}

      <div className='space-y-1'>
        <Label htmlFor='t-name'>회사명</Label>
        <Input
          id='t-name'
          aria-invalid={errorField === 'name'}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            clearErr();
          }}
        />
      </div>

      <div className='space-y-1'>
        <Label htmlFor='t-path'>
          접속 주소 (path) — <code>/t/&lt;path&gt;</code>
        </Label>
        <Input
          id='t-path'
          aria-invalid={errorField === 'path'}
          value={path}
          onChange={(e) => {
            setPath(e.target.value);
            clearErr();
          }}
          placeholder='예: acme (비우면 주소 접근 비활성)'
        />
      </div>

      {isEdit && (
        <div className='space-y-1'>
          <Label htmlFor='t-status'>상태</Label>
          <select
            id='t-status'
            className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value='active'>active</option>
            <option value='suspended'>suspended (로그인·API 차단)</option>
          </select>
        </div>
      )}

      {!isEdit && (
        <section className='space-y-2 rounded-md border border-dashed p-3'>
          <h2 className='text-sm font-semibold text-muted-foreground'>
            초기 SYSADMIN 프로비저닝{' '}
            <span className='font-normal'>(선택 — 나중에 편집에서도 가능)</span>
          </h2>
          <div className='grid gap-2 sm:grid-cols-2'>
            <Input
              placeholder='아이디'
              autoComplete='off'
              aria-invalid={errorField === 'adminUser'}
              value={adminUser}
              onChange={(e) => {
                setAdminUser(e.target.value);
                clearErr();
              }}
            />
            <Input
              placeholder='이메일'
              autoComplete='off'
              aria-invalid={errorField === 'adminEmail'}
              value={adminEmail}
              onChange={(e) => {
                setAdminEmail(e.target.value);
                clearErr();
              }}
            />
          </div>
          <PasswordInput
            placeholder='초기 비밀번호 (8자+)'
            autoComplete='new-password'
            aria-invalid={errorField === 'adminPw'}
            value={adminPw}
            onChange={(e) => {
              setAdminPw(e.target.value);
              clearErr();
            }}
          />
        </section>
      )}

      {error && <p className='text-sm text-destructive'>{error}</p>}

      <div className='flex justify-end'>
        <Button size='sm' onClick={save} disabled={saving}>
          {isEdit ? '저장' : '생성'}
        </Button>
      </div>

      {isEdit && (
        <>
          <ProvisionSection tenantId={tenant.id} />
          <div className='border-t pt-3'>
            <Button
              size='sm'
              variant='ghost'
              className='text-destructive'
              onClick={remove}
              disabled={saving}
            >
              <Trash2 className='size-4' /> 테넌트 삭제
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function ProvisionSection({ tenantId }: { tenantId: string }) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<{ field: 'u' | 'e' | 'p' | null; msg: string } | null>(
    null
  );

  async function save() {
    setErr(null);
    if (!username.trim() || !email.trim() || password.length < 8) {
      setErr({
        field: !username.trim() ? 'u' : !email.trim() ? 'e' : 'p',
        msg: '아이디·이메일·비밀번호(8자+)를 입력하세요.',
      });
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
    } catch (e) {
      const msg = errDetail(e) ?? '초기 관리자 생성에 실패했습니다.';
      // 중복 등은 대개 아이디 — 메시지에 '이메일'이 있으면 이메일 칸 강조.
      setErr({ field: msg.includes('이메일') ? 'e' : 'u', msg });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className='space-y-2 rounded-md border border-dashed p-3'>
      <h2 className='text-sm font-semibold text-muted-foreground'>
        초기 SYSADMIN 프로비저닝
      </h2>
      <div className='grid gap-2 sm:grid-cols-2'>
        <Input
          placeholder='아이디'
          aria-invalid={err?.field === 'u'}
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setErr(null);
          }}
        />
        <Input
          placeholder='이메일'
          aria-invalid={err?.field === 'e'}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setErr(null);
          }}
        />
      </div>
      <PasswordInput
        placeholder='초기 비밀번호 (8자+)'
        aria-invalid={err?.field === 'p'}
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          setErr(null);
        }}
      />
      {err && <p className='text-sm text-destructive'>{err.msg}</p>}
      <div className='flex justify-end'>
        <Button size='sm' variant='outline' onClick={save} disabled={saving}>
          관리자 생성
        </Button>
      </div>
    </section>
  );
}
