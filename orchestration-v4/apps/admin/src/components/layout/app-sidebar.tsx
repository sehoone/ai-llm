import { useLayout } from '@/context/layout-provider';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
} from '@/components/ui/sidebar';
import { useMenus } from '@/hooks/use-menus';
// import { AppTitle } from './app-title'
import { sidebarData } from './data/sidebar-data';
import { NavGroup } from './nav-group';
import { NavUser } from './nav-user';
import { TenantSwitcher } from './tenant-switcher';

export function AppSidebar() {
  const { collapsible, variant } = useLayout();
  // 메뉴는 DB 서버 트리(ADR-0037 §H) — capability로 필터됨. null=로딩(스켈레톤), []=빈 메뉴.
  // 정적 fallback을 쓰지 않아 "전체 노출 후 축소" 깜빡임이 없다(§G2).
  const serverGroups = useMenus();
  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader>
        {/* 테넌트 전환기 (ADR-0037 §G3) — 일반은 소속 배지, 교차 주체는 act-as 선택. */}
        <TenantSwitcher />
      </SidebarHeader>
      <SidebarContent>
        {serverGroups === null ? (
          <div className='space-y-1 px-2 py-2' aria-hidden>
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className='h-7 animate-pulse rounded-md bg-sidebar-accent/40'
              />
            ))}
          </div>
        ) : (
          serverGroups.map((props) => <NavGroup key={props.title} {...props} />)
        )}
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={sidebarData.user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
