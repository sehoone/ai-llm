// 등록된 admin 라우트 레지스트리 (ADR-0037 §H3) — 메뉴 경로 선택기의 원천.
// 메뉴는 페이지를 만들지 못하므로, 경로는 반드시 여기 등록된 실제 라우트 중에서 고른다(죽은 링크 방지).
// 새 페이지 추가 시: app/(authenticated)/<route>/page.tsx 생성 + 여기에 한 줄 추가.
// cap = 그 페이지가 실제 요구하는 capability(권장값) — 메뉴 required_capability 기본 제안에 사용.
export type AdminRoute = { path: string; label: string; cap: string | null };

export const ADMIN_ROUTES: AdminRoute[] = [
  { path: '/', label: '대시보드', cap: null },
  { path: '/assistants', label: '어시스턴트', cap: 'assistant:author' },
  { path: '/plugins', label: '플러그인', cap: 'plugin:author' },
  { path: '/rag-documents', label: 'RAG 문서', cap: 'rag:manage' },
  { path: '/chat-history', label: '대화 기록', cap: 'user:manage' },
  { path: '/users', label: '사용자 관리', cap: 'user:manage' },
  { path: '/organizations', label: '조직관리', cap: 'organization:manage' },
  { path: '/roles', label: '역할·권한', cap: 'role:manage' },
  { path: '/permissions', label: '권한 카탈로그', cap: 'permission:manage' },
  { path: '/llm-resources', label: 'LLM 리소스', cap: 'llm_resource:manage' },
  { path: '/api-keys', label: '인증 키', cap: 'user:manage' },
  { path: '/tenants', label: '테넌트', cap: 'tenant:manage' },
  { path: '/platform/grants', label: '교차 테넌트 위임', cap: 'tenant:provision' },
  { path: '/menus', label: '메뉴 관리', cap: 'menu:manage' },
  { path: '/settings', label: '설정', cap: null },
];

export function routeCap(path?: string | null): string | null {
  return ADMIN_ROUTES.find((r) => r.path === path)?.cap ?? null;
}
