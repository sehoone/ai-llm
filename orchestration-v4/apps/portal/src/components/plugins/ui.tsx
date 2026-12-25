'use client';

import * as React from 'react';
import {
  Braces,
  Brain,
  Briefcase,
  Check,
  ChevronRight,
  FileText,
  Languages,
  type LucideIcon,
  MessageSquare,
  Puzzle,
  Sparkles,
} from 'lucide-react';
import type { Plugin } from '@/api/plugins';
import { Button } from '@/components/ui/button';

// 플러그인 화면 공용 상수·프레젠테이션 조각 (ADR-0030). 페이지와 추가 폼·상세 시트가 공유한다.

export const ITEM_LABEL: Record<string, string> = {
  connector: '커넥터',
  skill: '스킬',
  rag: '지식',
  tool_policy: '도구 정책',
};

export const SKILL_ICONS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  code: Braces,
  document: FileText,
  message: MessageSquare,
  language: Languages,
  brain: Brain,
  business: Briefcase,
};
export const ICON_NAMES = Object.keys(SKILL_ICONS);
export const COLORS = [
  '#6366f1',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#8b5cf6',
];

export function skillIconEl(name: string, color?: string) {
  const Icon = SKILL_ICONS[name] ?? Sparkles;
  return <Icon className='size-5' style={color ? { color } : undefined} />;
}

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className='mb-8'>
      <div className='mb-3 flex items-center justify-between'>
        <h2 className='text-sm font-semibold'>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Grid({ children }: { children: React.ReactNode }) {
  return <div className='grid gap-2 sm:grid-cols-2'>{children}</div>;
}

export function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <p className='rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground'>
      {children}
    </p>
  );
}

export function Row({
  icon,
  color,
  name,
  desc,
  trailing,
  onClick,
  badge,
}: {
  icon: React.ReactNode;
  color: string;
  name: string;
  desc?: string;
  trailing?: React.ReactNode;
  onClick?: () => void;
  badge?: React.ReactNode;
}) {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={`flex items-center gap-3 rounded-lg border border-border bg-card p-3 transition ${
        onClick ? 'cursor-pointer hover:border-ring hover:shadow-sm' : ''
      }`}
    >
      <span
        className='flex size-9 shrink-0 items-center justify-center rounded-lg'
        style={{ backgroundColor: `${color}1a`, color }}
      >
        {icon}
      </span>
      <div className='min-w-0 flex-1'>
        <div className='flex items-center gap-1'>
          <span className='truncate text-sm font-medium'>{name}</span>
          {badge}
        </div>
        {desc && (
          <div className='truncate text-xs text-muted-foreground'>{desc}</div>
        )}
      </div>
      {trailing && (
        <div className='flex shrink-0 items-center gap-0.5'>{trailing}</div>
      )}
    </div>
  );
}

export function PluginRow({
  p,
  catName,
  onClick,
}: {
  p: Plugin;
  catName: string;
  onClick: () => void;
}) {
  return (
    <Row
      icon={<Puzzle className='size-5' />}
      color={p.color}
      name={p.name}
      desc={p.description || catName}
      onClick={onClick}
      badge={
        p.installed ? (
          <Check className='size-3.5 text-emerald-600' aria-label='연결됨' />
        ) : undefined
      }
      trailing={<ChevronRight className='size-4 text-muted-foreground' />}
    />
  );
}

export function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs transition ${
        active
          ? 'border-ring bg-accent font-medium text-accent-foreground'
          : 'border-border text-muted-foreground hover:bg-accent/50'
      }`}
    >
      {children}
    </button>
  );
}

export function FormCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className='mb-6 space-y-3 rounded-xl border border-border bg-card p-4'>
      <div className='text-sm font-medium'>{title}</div>
      {children}
    </div>
  );
}

export function FormActions({
  onCancel,
  onSave,
  saving,
  saveLabel,
}: {
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  saveLabel: string;
}) {
  return (
    <div className='flex justify-end gap-2'>
      <Button variant='outline' onClick={onCancel} disabled={saving}>
        취소
      </Button>
      <Button onClick={onSave} disabled={saving}>
        {saveLabel}
      </Button>
    </div>
  );
}
