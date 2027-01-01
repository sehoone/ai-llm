'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { menusApi, type MenuNode } from '@/api/menus';

// 서버 리졸브 메뉴 트리(ADR-0037 §H2)를 한 번만 가져와 사이드바·페이지 상단 바가 공유한다.
// null = 로딩 중, [] = 로드됨/실패(빈 메뉴). 정적 fallback은 쓰지 않는다(§G2 깜빡임 방지).
type MenuContextValue = { tree: MenuNode[] | null };

const MenuContext = createContext<MenuContextValue>({ tree: null });

export function MenuProvider({ children }: { children: React.ReactNode }) {
  const [tree, setTree] = useState<MenuNode[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    menusApi
      .tree()
      .then((t) => {
        if (!cancelled) setTree(t);
      })
      .catch(() => {
        if (!cancelled) setTree([]); // 실패해도 전체 메뉴 노출 금지 — 빈 메뉴
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return <MenuContext value={{ tree }}>{children}</MenuContext>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useMenuTree(): MenuNode[] | null {
  return useContext(MenuContext).tree;
}
