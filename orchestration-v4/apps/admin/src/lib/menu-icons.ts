import {
  Bot,
  Building2,
  FileText,
  Key,
  KeyRound,
  LayoutDashboard,
  ListTodo,
  Menu,
  Puzzle,
  Settings,
  ShieldCheck,
  Users,
  UsersRound,
  Zap,
} from 'lucide-react';

// DB 메뉴(ADR-0037 §H)의 icon 문자열 → lucide 컴포넌트. 미등록은 기본(ListTodo).
const ICONS: Record<string, React.ElementType> = {
  LayoutDashboard,
  Bot,
  Puzzle,
  FileText,
  Zap,
  ListTodo,
  Users,
  UsersRound,
  ShieldCheck,
  Settings,
  Key,
  Building2,
  KeyRound,
  Menu,
};

export function menuIcon(name?: string | null): React.ElementType {
  return (name && ICONS[name]) || ListTodo;
}

// 아이콘 선택기용 등록 아이콘 이름 목록(ADR-0037 §H3 — lucide 이름 고정 목록).
export const ICON_NAMES: string[] = Object.keys(ICONS);
