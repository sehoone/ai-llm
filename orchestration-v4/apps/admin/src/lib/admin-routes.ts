// 등록된 admin 라우트 레지스트리 (ADR-0037 §H3) — 메뉴 경로 선택기의 원천.
// 메뉴는 페이지를 만들지 못하므로, 경로는 반드시 여기 등록된 실제 라우트 중에서 고른다(죽은 링크 방지).
// 새 페이지 추가 시: app/(authenticated)/<route>/page.tsx 생성 + 여기에 한 줄 추가.
// cap = 그 페이지가 실제 요구하는 capability(권장값) — 메뉴 required_capability 기본 제안에 사용.
export type AdminRoute = { path: string; label: string; cap: string | null };

export const ADMIN_ROUTES: AdminRoute[] = [
  { path: '/', label: 'Dashboard', cap: null },
  { path: '/assistants', label: 'Assistants', cap: 'assistant:author' },
  { path: '/plugins', label: 'Plugins', cap: 'plugin:author' },
  { path: '/rag-documents', label: 'RAG Documents', cap: 'rag:manage' },
  { path: '/workflows', label: 'Workflows', cap: 'workflow:manage' },
  { path: '/chat-history', label: 'Chat History', cap: 'user:manage' },
  { path: '/users', label: 'User Management', cap: 'user:manage' },
  { path: '/groups', label: 'User Groups', cap: 'group:manage' },
  { path: '/roles', label: 'Roles & Permissions', cap: 'role:manage' },
  { path: '/permissions', label: 'Permissions', cap: 'permission:manage' },
  { path: '/llm-resources', label: 'LLM Resources', cap: 'llm_resource:manage' },
  { path: '/api-keys', label: 'Auth Keys', cap: 'user:manage' },
  { path: '/tenants', label: 'Tenants', cap: 'tenant:manage' },
  { path: '/platform/grants', label: 'Cross-tenant Grants', cap: 'tenant:provision' },
  { path: '/menus', label: 'Menus', cap: 'menu:manage' },
  { path: '/settings', label: 'Settings', cap: null },
];

export function routeCap(path?: string | null): string | null {
  return ADMIN_ROUTES.find((r) => r.path === path)?.cap ?? null;
}
