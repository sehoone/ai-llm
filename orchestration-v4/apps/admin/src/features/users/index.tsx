'use client';

import { useEffect, useState } from 'react';
import { Plus, Users as UsersIcon } from 'lucide-react';
import { rolesApi, type Role } from '@/api/roles';
import { Button } from '@/components/ui/button';
import { UsersTable } from './components/users-table';
import { UserDialog } from './components/user-dialog';
import { type User } from './data/schema';

// 사용자 관리 + 역할 배정 (ADR-0037 §I2) — 하우스 표준 data-table(서버 페이지네이션). 테넌트 화면과 동형.
// 생성·프로필 편집·역할 배정·삭제는 다이얼로그.
export function Users() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [dialog, setDialog] = useState<{ open: boolean; user: User | null }>({
    open: false,
    user: null,
  });

  useEffect(() => {
    let cancelled = false;
    rolesApi
      .list()
      .then((rs) => {
        if (!cancelled) setRoles(rs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const close = () => setDialog({ open: false, user: null });
  const reloadAndClose = () => {
    close();
    setReloadKey((k) => k + 1);
  };

  return (
    <div className='flex flex-1 flex-col gap-4 p-4'>
      <div className='flex items-center justify-between'>
        <h1 className='flex items-center gap-2 text-lg font-semibold'>
          <UsersIcon className='size-5' /> 사용자 관리
        </h1>
        <Button size='sm' onClick={() => setDialog({ open: true, user: null })}>
          <Plus className='size-4' /> 새 사용자
        </Button>
      </div>

      <UsersTable
        roles={roles}
        reloadKey={reloadKey}
        onEdit={(u) => setDialog({ open: true, user: u })}
      />

      <UserDialog
        open={dialog.open}
        user={dialog.user}
        roles={roles}
        onClose={close}
        onSaved={reloadAndClose}
        onDeleted={reloadAndClose}
      />
    </div>
  );
}
