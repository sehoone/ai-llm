'use client';

import { useEffect, useState } from 'react';
import { menusApi, type MenuNode } from '@/api/menus';
import { menuIcon } from '@/lib/menu-icons';
import type { NavGroup, NavLink } from '@/components/layout/types';

// 서버 리졸브 메뉴 트리(ADR-0037 §H2·§G2)를 사이드바 NavGroup[]로 변환.
// 로드 전/실패 시 null → app-sidebar가 정적 fallback 사용.
export function useMenus(): NavGroup[] | null {
  const [groups, setGroups] = useState<NavGroup[] | null>(null);
  useEffect(() => {
    menusApi
      .tree()
      .then((tree) => setGroups(transform(tree)))
      .catch(() => setGroups(null));
  }, []);
  return groups;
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
    ? [{ title: 'General', items: standalone }, ...groups]
    : groups;
}
