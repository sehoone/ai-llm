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
