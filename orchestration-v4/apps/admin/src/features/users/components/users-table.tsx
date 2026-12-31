'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { format } from 'date-fns';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { usersApi } from '@/api/users';
import { type Role } from '@/api/roles';
import { useTableUrlState } from '@/hooks/use-table-url-state';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { DataTablePagination } from '@/components/data-table';
import { type User } from '../data/schema';

// 역할 표시명 — roleId(권한 원천)가 있으면 역할명, 없으면 builtin slug 캐시 (ADR-0037 §B).
function roleName(roles: Role[], u: User): string {
  if (u.roleId) {
    const r = roles.find((x) => x.id === u.roleId);
    if (r) return r.name;
  }
  return u.role?.toLowerCase() ?? '-';
}

// 사용자 관리 테이블 (ADR-0037 §I2) — 테넌트 화면과 동형: 서버 페이지네이션 + 아이디·이메일 검색 + 상태 필터.
// 정렬 UI는 두지 않는다 — 서버가 생성일 역순 고정.
export function UsersTable({
  roles,
  reloadKey,
  onEdit,
}: {
  roles: Role[];
  reloadKey: number;
  onEdit: (u: User) => void;
}) {
  const [data, setData] = useState<User[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState('');

  const {
    globalFilter,
    onGlobalFilterChange,
    pagination,
    onPaginationChange,
    ensurePageInRange,
  } = useTableUrlState({
    pagination: { defaultPage: 1, defaultPageSize: 20 },
    globalFilter: { enabled: true, key: 'q' },
  });

  const load = useCallback(async () => {
    try {
      const offset = pagination.pageIndex * pagination.pageSize;
      const res = await usersApi.page({
        limit: pagination.pageSize,
        offset,
        q: globalFilter ?? '',
        status: status || undefined,
      });
      // 방어: 구버전 API가 배열을 반환해도(페이지네이션 미반영) 크래시 없이 처리.
      setData(res?.items ?? []);
      setTotal(res?.total ?? 0);
    } catch {
      toast.error('사용자를 불러오지 못했습니다.');
    }
  }, [pagination.pageIndex, pagination.pageSize, globalFilter, status]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const columns: ColumnDef<User>[] = [
    {
      accessorKey: 'username',
      header: '아이디',
      cell: ({ row }) => (
        <span className='font-medium'>{row.original.username}</span>
      ),
    },
    {
      accessorKey: 'email',
      header: '이메일',
      cell: ({ row }) => (
        <span className='text-sm text-muted-foreground'>
          {row.original.email}
        </span>
      ),
    },
    {
      id: 'role',
      header: '역할',
      cell: ({ row }) => (
        <Badge variant='outline'>{roleName(roles, row.original)}</Badge>
      ),
    },
    {
      accessorKey: 'status',
      header: '상태',
      cell: ({ row }) => (
        <Badge
          variant={row.original.status === 'active' ? 'secondary' : 'destructive'}
        >
          {row.original.status}
        </Badge>
      ),
    },
    {
      accessorKey: 'createdAt',
      header: '생성일',
      cell: ({ row }) =>
        row.original.createdAt ? (
          <span className='text-nowrap text-sm text-muted-foreground'>
            {format(new Date(row.original.createdAt), 'yyyy-MM-dd')}
          </span>
        ) : (
          <span className='text-xs text-muted-foreground'>-</span>
        ),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className='text-end' onClick={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant='ghost' size='icon' aria-label='액션'>
                <MoreHorizontal className='size-4' />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end'>
              <DropdownMenuItem onClick={() => onEdit(row.original)}>
                편집
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ];

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    state: { pagination, globalFilter: globalFilter ?? '' },
    manualPagination: true,
    rowCount: total,
    onPaginationChange,
    onGlobalFilterChange,
    getCoreRowModel: getCoreRowModel(),
    autoResetPageIndex: false,
  });

  useEffect(() => {
    ensurePageInRange(table.getPageCount());
  }, [table, ensurePageInRange]);

  return (
    <div className='flex flex-1 flex-col gap-4'>
      <div className='flex items-center gap-2'>
        <Input
          placeholder='아이디·이메일 검색…'
          value={globalFilter ?? ''}
          onChange={(e) => {
            onGlobalFilterChange?.(e.target.value);
            table.setPageIndex(0);
          }}
          className='h-8 w-[180px] lg:w-[260px]'
        />
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            table.setPageIndex(0);
          }}
          className='h-8 rounded-md border bg-background px-2 text-sm'
        >
          <option value=''>전체 상태</option>
          <option value='active'>active</option>
          <option value='inactive'>inactive</option>
          <option value='invited'>invited</option>
          <option value='suspended'>suspended</option>
        </select>
      </div>

      <div className='overflow-hidden rounded-md border'>
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id} className='group/row'>
                {hg.headers.map((header) => (
                  <TableHead key={header.id} colSpan={header.colSpan}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  className={cn('group/row cursor-pointer')}
                  onClick={() => onEdit(row.original)}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={columns.length} className='h-24 text-center'>
                  사용자가 없습니다.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <DataTablePagination table={table} className='mt-auto' />
    </div>
  );
}
