'use client';

import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { type MenuNode } from '@/api/menus';
import { menuIcon } from '@/lib/menu-icons';
import { stripTenantBase } from '@/lib/tenant-path';
import type { NavGroup, NavLink } from '@/components/layout/types';
import { useMenuTree } from '@/context/menu-provider';

// 공유 메뉴 트리(MenuProvider)를 사이드바 NavGroup[]로 변환.
// null = 로딩 중(스켈레톤), [] = 로드됨/실패(빈 메뉴).
export function useMenus(): NavGroup[] | null {
  const tree = useMenuTree();
  return useMemo(() => (tree === null ? null : transform(tree)), [tree]);
}

// 현재 경로에 해당하는 메뉴 노드(제목·설명) — 페이지 상단 바 tooltip용(§H3).
// 정확 일치 우선, 없으면 하위 경로(prefix) 매칭(예: /rag-documents/123 → RAG 문서).
export function useActiveMenu(): Pick<MenuNode, 'title' | 'description'> | null {
  const tree = useMenuTree();
  const pathname = usePathname();
  return useMemo(() => {
    if (!tree) return null;
    // 메뉴 path는 테넌트 프리픽스가 없으므로 현재 경로에서 `/t/<tenant>`를 벗겨 비교한다(ADR-0037 §A3).
    const node = findByPath(flatten(tree), stripTenantBase(pathname ?? ''));
    return node ? { title: node.title, description: node.description } : null;
  }, [tree, pathname]);
}

function flatten(tree: MenuNode[]): MenuNode[] {
  const out: MenuNode[] = [];
  const walk = (nodes: MenuNode[]) => {
    for (const n of nodes) {
      out.push(n);
      if (n.children?.length) walk(n.children);
    }
  };
  walk(tree);
  return out;
}

function findByPath(nodes: MenuNode[], pathname: string): MenuNode | null {
  const exact = nodes.find((n) => n.path === pathname);
  if (exact) return exact;
  // 하위 경로: 가장 긴 path prefix 우선('/'는 prefix 매칭 제외).
  return (
    nodes
      .filter((n) => n.path && n.path !== '/' && pathname.startsWith(`${n.path}/`))
      .sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))[0] ?? null
  );
}

function toLink(n: MenuNode): NavLink {
  return { title: n.title, url: n.path ?? '#', icon: menuIcon(n.icon) };
}

function transform(tree: MenuNode[]): NavGroup[] {
  const standalone: NavLink[] = [];
  const groups: NavGroup[] = [];
  for (const node of tree) {
    if (node.children && node.children.length > 0) {
      groups.push({ title: node.title, items: node.children.map(toLink) });
    } else if (node.path) {
      standalone.push(toLink(node));
    }
  }
  return standalone.length > 0
    ? [{ title: '일반', items: standalone }, ...groups]
    : groups;
}
