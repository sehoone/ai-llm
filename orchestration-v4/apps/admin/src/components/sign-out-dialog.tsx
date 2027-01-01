'use client';

import { useAuthStore } from '@/stores/auth-store';
import { useTenantStore } from '@/stores/tenant-store';
import { useTenantRouter } from '@/components/tenant-nav';
import { buildLogoutUrl } from '@/lib/oidc';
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
    const idToken = auth.idToken;
    auth.reset();
    tenantReset();
    // IdP 세션 종료 지원 시 그쪽으로, 아니면 로컬 로그아웃 후 테넌트 로그인으로(ADR-0037 §A3).
    const logoutUrl = await buildLogoutUrl(idToken);
    if (logoutUrl) {
      window.location.href = logoutUrl;
    } else {
      router.replace('/login');
    }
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
