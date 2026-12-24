import { Shield, Users } from 'lucide-react';
import { type UserStatus } from './schema';

export const callTypes = new Map<UserStatus, string>([
  ['active', 'bg-teal-100/30 text-teal-900 dark:text-teal-200 border-teal-200'],
  ['inactive', 'bg-neutral-300/40 border-neutral-300'],
  ['invited', 'bg-sky-200/40 text-sky-900 dark:text-sky-100 border-sky-300'],
  [
    'suspended',
    'bg-destructive/10 dark:bg-destructive/50 text-destructive dark:text-primary border-destructive/10',
  ],
]);

// 역할 3단계 (ADR-0035): SYSADMIN(시스템 관리자) · MANAGER(중간 관리자) · USER(일반 사용자)
export const roles = [
  {
    label: 'Sysadmin',
    value: 'SYSADMIN',
    icon: Shield,
  },
  {
    label: 'Manager',
    value: 'MANAGER',
    icon: Users,
  },
  {
    label: 'User',
    value: 'USER',
    icon: Users,
  },
] as const;
