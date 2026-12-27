'use client';

import { useEffect, useState } from 'react';
import { menusApi, type MenuNode } from '@/api/menus';
import { menuIcon } from '@/lib/menu-icons';
import type { NavGroup, NavLink } from '@/components/layout/types';

// 서버 리졸브 메뉴 트리(ADR-0037 §H2·§G2)를 사이드바 NavGroup[]로 변환.
// null = 로딩 중(스켈레톤), [] = 로드됨/실패(빈 메뉴). 정적 fallback은 쓰지 않는다 —
// capability로 필터되지 않은 전체 메뉴가 먼저 번쩍 노출되는 것을 막기 위함(§G2).
export function useMenus(): NavGroup[] | null {
  const [groups, setGroups] = useState<NavGroup[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    menusApi
      .tree()
      .then((tree) => {
        if (!cancelled) setGroups(transform(tree));
      })
      .catch(() => {
        if (!cancelled) setGroups([]); // 실패해도 전체 메뉴 노출 금지 — 빈 메뉴
      });
    return () => {
      cancelled = true;
    };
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
