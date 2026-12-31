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
import { tenantsApi, type Tenant } from '@/api/tenants';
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

// 테넌트 관리 테이블 (ADR-0037 §A6). 서버 페이지네이션 + 이름·주소 검색 + 상태 필터.
// 정렬 UI는 두지 않는다 — 서버가 생성일 역순 고정(페이지 단위 클라 정렬은 오해를 부름).
export function TenantsTable({
  reloadKey,
  onEdit,
}: {
  reloadKey: number;
  onEdit: (t: Tenant) => void;
}) {
  const [data, setData] = useState<Tenant[]>([]);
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
      const res = await tenantsApi.page({
        limit: pagination.pageSize,
        offset,
        q: globalFilter ?? '',
        status: status || undefined,
      });
      setData(res.items);
      setTotal(res.total);
    } catch {
      toast.error('테넌트를 불러오지 못했습니다.');
    }
  }, [pagination.pageIndex, pagination.pageSize, globalFilter, status]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const columns: ColumnDef<Tenant>[] = [
    {
      accessorKey: 'name',
      header: '회사명',
      cell: ({ row }) => (
        <span className='font-medium'>{row.original.name}</span>
      ),
    },
    {
      accessorKey: 'path',
      header: '접속 주소',
      cell: ({ row }) =>
        row.original.path ? (
          <code className='text-xs text-muted-foreground'>
            /t/{row.original.path}
          </code>
        ) : (
          <span className='text-xs text-muted-foreground'>미설정</span>
        ),
    },
    {
      accessorKey: 'status',
      header: '상태',
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.status === 'active' ? 'secondary' : 'destructive'
          }
        >
          {row.original.status}
        </Badge>
      ),
    },
    {
      accessorKey: 'createdAt',
      header: '생성일',
      cell: ({ row }) => (
        <span className='text-nowrap text-sm text-muted-foreground'>
          {format(new Date(row.original.createdAt), 'yyyy-MM-dd')}
        </span>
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
          placeholder='이름·주소 검색…'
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
                <TableCell
                  colSpan={columns.length}
                  className='h-24 text-center'
                >
                  테넌트가 없습니다.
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
