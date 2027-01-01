'use client';

import { format } from 'date-fns';
import { type ColumnDef } from '@tanstack/react-table';
import { type ChatHistoryResponse } from '@/types/chat-api';
import { ArrowRight, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DataTableColumnHeader } from '@/components/data-table';
import { TenantLink } from '@/components/tenant-nav';

// 컬럼 cell은 렌더 함수라 훅을 직접 못 쓴다 — 테넌트 프리픽스 링크를 작은 컴포넌트로 분리(ADR-0037 §A3).
function DetailLink({ id }: { id: string | number }) {
  return (
    <Button variant='ghost' size='icon' asChild>
      <TenantLink href={`/chat-history/${id}`}>
        <ArrowRight className='h-4 w-4' />
        <span className='sr-only'>View detail</span>
      </TenantLink>
    </Button>
  );
}

export const chatHistoryColumns: ColumnDef<ChatHistoryResponse>[] = [
  {
    accessorKey: 'createdAt',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title='Date' />
    ),
    cell: ({ row }) => {
      const date = new Date(row.getValue('createdAt'));
      return (
        <div className='text-nowrap'>{format(date, 'yyyy-MM-dd HH:mm:ss')}</div>
      );
    },
  },
  {
    accessorKey: 'userEmail',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title='User' />
    ),
  },
  {
    accessorKey: 'sessionName',
    header: 'Session',
    enableSorting: false,
    cell: ({ row }) => {
      const name = row.getValue('sessionName') as string;
      const id = row.original.sessionId;
      return (
        <div className='flex flex-col'>
          <span className='font-medium'>{name || 'No Name'}</span>
          <span className='text-xs text-muted-foreground'>
            {id.substring(0, 8)}...
          </span>
        </div>
      );
    },
  },
  {
    accessorKey: 'question',
    header: 'Question',
    enableSorting: false,
    cell: ({ row }) => {
      const attachments = row.original.attachments ?? [];
      return (
        <div className='flex max-w-[300px] items-center gap-2'>
          <span className='truncate' title={row.getValue('question')}>
            {row.getValue('question')}
          </span>
          {attachments.length > 0 && (
            <span className='flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground'>
              <Paperclip className='h-3 w-3' />
              {attachments.length}
            </span>
          )}
        </div>
      );
    },
  },
  {
    accessorKey: 'answer',
    header: 'Answer',
    enableSorting: false,
    cell: ({ row }) => {
      return (
        <div className='max-w-[400px] truncate' title={row.getValue('answer')}>
          {row.getValue('answer')}
        </div>
      );
    },
  },
  {
    id: 'actions',
    cell: ({ row }) => <DetailLink id={row.original.id} />,
  },
];
