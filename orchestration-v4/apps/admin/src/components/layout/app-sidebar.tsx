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
  // 메뉴는 DB 서버 트리(ADR-0037 §H) — capability로 필터됨. 로드 전/실패 시 정적 fallback.
  const serverGroups = useMenus();
  const navGroups = serverGroups ?? sidebarData.navGroups;
  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader>
        {/* 테넌트 전환기 (ADR-0037 §G3) — 일반은 소속 배지, 교차 주체는 act-as 선택. */}
        <TenantSwitcher />
      </SidebarHeader>
      <SidebarContent>
        {navGroups.map((props) => (
          <NavGroup key={props.title} {...props} />
        ))}
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={sidebarData.user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
