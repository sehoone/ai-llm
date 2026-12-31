'use client';

import { useState } from 'react';
import { Building2, Plus } from 'lucide-react';
import { type Tenant } from '@/api/tenants';
import { Button } from '@/components/ui/button';
import { TenantsTable } from './components/tenants-table';
import { TenantDialog } from './components/tenant-dialog';

// 테넌트(회사) 관리 (ADR-0037 §A6) — 하우스 표준 data-table(서버 페이지네이션). 플랫폼 전용.
// 생성·편집·프로비저닝·삭제는 다이얼로그.
export function Tenants() {
  const [reloadKey, setReloadKey] = useState(0);
  const [dialog, setDialog] = useState<{ open: boolean; tenant: Tenant | null }>(
    { open: false, tenant: null }
  );

  const close = () => setDialog({ open: false, tenant: null });
  const reloadAndClose = () => {
    close();
    setReloadKey((k) => k + 1);
  };

  return (
    <div className='flex flex-1 flex-col gap-4 p-4'>
      <div className='flex items-center justify-between'>
        <h1 className='flex items-center gap-2 text-lg font-semibold'>
          <Building2 className='size-5' /> 테넌트 (회사)
        </h1>
        <Button size='sm' onClick={() => setDialog({ open: true, tenant: null })}>
          <Plus className='size-4' /> 새 테넌트
        </Button>
      </div>

      <TenantsTable
        reloadKey={reloadKey}
        onEdit={(t) => setDialog({ open: true, tenant: t })}
      />

      <TenantDialog
        open={dialog.open}
        tenant={dialog.tenant}
        onClose={close}
        onSaved={reloadAndClose}
        onDeleted={reloadAndClose}
      />
    </div>
  );
}
