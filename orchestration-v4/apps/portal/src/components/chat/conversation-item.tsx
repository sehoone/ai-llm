'use client';

import * as React from 'react';
import { FolderKanban, MoreHorizontal, Pencil, Share2, Trash2 } from 'lucide-react';
import type { ChatSession } from '@/api/chat';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';

export function ConversationItem({
  session,
  active,
  project,
  onSelect,
  onRename,
  onRequestDelete,
  onRequestShare,
}: {
  session: ChatSession;
  active: boolean;
  // 소속 프로젝트 메타(ADR-0021) — 있으면 일반 대화와 구분되게 배지 표시.
  project?: { name: string; color: string };
  onSelect: () => void;
  onRename: (id: string, title: string) => void;
  onRequestDelete: (session: ChatSession) => void;
  onRequestShare?: (session: ChatSession) => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(session.title);

  // 편집 중이 아니면 draft가 항상 최신 제목을 반영하도록 렌더 중 보정(effect 불필요).
  if (!editing && draft !== session.title) {
    setDraft(session.title);
  }

  function commit() {
    setEditing(false);
    const t = draft.trim();
    if (t && t !== session.title) onRename(session.id, t);
  }

  if (editing) {
    return (
      <Input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') setEditing(false);
        }}
        className='h-8'
      />
    );
  }

  return (
    <div
      className={cn(
        'group/item flex items-center rounded-md',
        active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'
      )}
    >
      <button
        onClick={onSelect}
        className='min-w-0 flex-1 px-3 py-2 text-start'
        title={session.title || '새 대화'}
      >
        <span className='block truncate text-sm'>
          {session.title || '새 대화'}
        </span>
        {project && (
          <span className='mt-0.5 flex items-center gap-1 text-xs text-muted-foreground'>
            <FolderKanban
              className='size-3 shrink-0'
              style={{ color: project.color }}
            />
            <span className='truncate'>{project.name}</span>
          </span>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className='me-1 rounded p-1 text-muted-foreground opacity-0 transition group-hover/item:opacity-100 hover:bg-background/60 data-[state=open]:opacity-100'
            aria-label='대화 메뉴'
          >
            <MoreHorizontal className='size-4' />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem onClick={() => setEditing(true)}>
            <Pencil /> 이름 변경
          </DropdownMenuItem>
          {onRequestShare && (
            <DropdownMenuItem onClick={() => onRequestShare(session)}>
              <Share2 /> 공유
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant='destructive'
            onClick={() => onRequestDelete(session)}
          >
            <Trash2 /> 삭제
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
