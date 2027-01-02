'use client';

import api from '@/api/axios';
import { useAuthStore } from '@/stores/auth-store';
import { useTenantStore } from '@/stores/tenant-store';
import { useTenantRouter } from '@/components/tenant-nav';
import { ConfirmDialog } from '@/components/confirm-dialog';

interface SignOutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SignOutDialog({ open, onOpenChange }: SignOutDialogProps) {
  // useTenantRouter: replace('/login')가 현재 테넌트 베이스를 자동 프리픽스 → 같은 테넌트 로그인으로 복귀.
  const router = useTenantRouter();
  const { auth } = useAuthStore();
  const tenantReset = useTenantStore((s) => s.reset);

  const handleSignOut = async () => {
    // httpOnly 쿠키(ADR-0045)는 JS가 못 지우므로 **서버 /auth/logout**이 쿠키 제거 + 토큰 폐기한다.
    try {
      await api.post('v1/auth/logout');
    } catch {
      /* 멱등 — 실패해도 로컬 상태는 비우고 로그인으로 */
    }
    auth.reset();
    tenantReset();
    router.replace('/login');
  };

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title='Sign out'
      desc='Are you sure you want to sign out? You will need to sign in again to access your account.'
      confirmText='Sign out'
      destructive
      handleConfirm={handleSignOut}
      className='sm:max-w-sm'
    />
  );
}
