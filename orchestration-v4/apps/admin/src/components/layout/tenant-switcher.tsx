'use client';

import * as React from 'react';
import { Building2, Check, ChevronsUpDown } from 'lucide-react';
import { sessionApi } from '@/api/session';
import { tenantsApi, type Tenant } from '@/api/tenants';
import { useTenantStore } from '@/stores/tenant-store';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';

// 테넌트 전환기 (ADR-0037 §G3). 일반 사용자는 소속 테넌트 배지(읽기 전용). 교차 주체(§F)는
// 작업 대상 테넌트를 선택 → actAsTenant 저장(axios가 X-Act-As-Tenant 첨부) + 새로고침으로
// 메뉴·데이터를 그 테넌트 기준으로 재구성.
export function TenantSwitcher() {
  const platformScope = useTenantStore((s) => s.platformScope);
  const tenantSlug = useTenantStore((s) => s.tenantSlug);
  const tenantName = useTenantStore((s) => s.tenantName);
  const actAsTenant = useTenantStore((s) => s.actAsTenant);
  const setActAsTenant = useTenantStore((s) => s.setActAsTenant);

  const setMe = useTenantStore((s) => s.setMe);
  const isPlatform = platformScope !== 'NONE';
  const [tenants, setTenants] = React.useState<Tenant[]>([]);

  // 새로고침 시 store(in-memory)가 비므로 /auth/me로 테넌트·권한 컨텍스트를 복원(§G2).
  React.useEffect(() => {
    sessionApi.me().then(setMe).catch(() => {});
  }, [setMe]);

  React.useEffect(() => {
    if (!isPlatform) return;
    tenantsApi
      .list()
      .then((all) =>
        setTenants(
          Array.isArray(platformScope)
            ? all.filter((t) => platformScope.includes(t.id))
            : all
        )
      )
      .catch(() => {});
  }, [isPlatform, platformScope]);

  function selectTenant(id: string | null) {
    setActAsTenant(id);
    if (typeof window !== 'undefined') window.location.reload();
  }

  const activeLabel = actAsTenant
    ? (tenants.find((t) => t.id === actAsTenant)?.name ?? '대상 테넌트')
    : (tenantName ?? tenantSlug ?? '플랫폼');

  // 일반 사용자 — 소속 테넌트 배지(전환 불가).
  if (!isPlatform) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton size='lg'>
            <div className='flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground'>
              <Building2 className='size-4' />
            </div>
            <div className='grid flex-1 text-start text-sm leading-tight'>
              <span className='truncate font-semibold'>
                {tenantName ?? tenantSlug ?? 'AI ADMIN'}
              </span>
              <span className='truncate text-xs'>테넌트</span>
            </div>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }

  // 교차 주체 — 작업 대상 테넌트 선택 드롭다운.
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size='lg'
              className='data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground'
            >
              <div className='flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground'>
                <Building2 className='size-4' />
              </div>
              <div className='grid flex-1 text-start text-sm leading-tight'>
                <span className='truncate font-semibold'>{activeLabel}</span>
                <span className='truncate text-xs'>작업 대상 테넌트</span>
              </div>
              <ChevronsUpDown className='ms-auto size-4' />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className='w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg'
            align='start'
            side='right'
            sideOffset={4}
          >
            <DropdownMenuLabel className='text-xs text-muted-foreground'>
              작업 대상 테넌트 (act-as)
            </DropdownMenuLabel>
            <DropdownMenuItem onClick={() => selectTenant(null)} className='gap-2 p-2'>
              플랫폼 (홈)
              {!actAsTenant && <Check className='ms-auto size-4' />}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {tenants.map((t) => (
              <DropdownMenuItem
                key={t.id}
                onClick={() => selectTenant(t.id)}
                className='gap-2 p-2'
              >
                <span className='truncate'>{t.name}</span>
                {actAsTenant === t.id && <Check className='ms-auto size-4' />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
