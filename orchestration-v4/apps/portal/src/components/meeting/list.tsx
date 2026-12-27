'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Mic, Plus, Share2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { meetingApi, type MeetingSummary } from '@/api/meetings';
import { logger } from '@/lib/logger';
import { usePageHeader } from '@/hooks/use-page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ShareDialog } from '@/components/share-dialog';
import { formatDuration, isProcessing } from './lib';
import { NewMeetingDialog } from './new-meeting-dialog';
import { StatusBadge } from './status-badge';

export function MeetingList() {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<MeetingSummary | null>(null);

  const {
    data: meetings = [],
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['meetings'],
    queryFn: meetingApi.list,
    refetchInterval: (query) => {
      const items = query.state.data;
      return items && items.some((m) => isProcessing(m.status)) ? 3000 : false;
    },
  });

  // 공유됨 (ADR-0037 §C3) — 동료가 나에게 공유한 회의록.
  const { data: shared = [] } = useQuery({
    queryKey: ['meetings', 'shared'],
    queryFn: meetingApi.listShared,
  });

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm('이 회의록을 삭제하시겠습니까?')) return;
    try {
      await meetingApi.remove(id);
      toast.success('삭제되었습니다.');
      refetch();
    } catch (error) {
      logger.error(error);
      toast.error('삭제에 실패했습니다.');
    }
  };

  usePageHeader(
    {
      title: (
        <span className='flex items-center gap-2'>
          <Mic className='size-4' /> 회의록
        </span>
      ),
      actions: (
        <Button size='sm' onClick={() => setDialogOpen(true)}>
          <Plus className='size-4' /> 새 회의록
        </Button>
      ),
    },
    []
  );

  return (
    <div className='mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-8'>
      <p className='text-sm text-muted-foreground'>
        녹음 또는 파일로 회의록을 자동 생성합니다.
      </p>

      <div className='overflow-hidden rounded-lg border'>
        {/* header row */}
        <div className='flex items-center gap-3 border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground'>
          <span className='flex-1'>제목</span>
          <span className='w-28 shrink-0'>상태</span>
          <span className='w-16 shrink-0'>길이</span>
          <span className='hidden w-40 shrink-0 sm:block'>생성일</span>
          <span className='w-16 shrink-0' />
        </div>

        {isLoading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className='border-b px-4 py-3 last:border-b-0'>
              <Skeleton className='h-6 w-full' />
            </div>
          ))
        ) : meetings.length === 0 ? (
          <div className='px-4 py-10 text-center text-sm text-muted-foreground'>
            아직 회의록이 없습니다. “새 회의록”으로 시작하세요.
          </div>
        ) : (
          meetings.map((m) => (
            <div
              key={m.id}
              className='flex cursor-pointer items-center gap-3 border-b px-4 py-3 text-sm last:border-b-0 hover:bg-muted/40'
              onClick={() => router.push(`/meeting-minutes/${m.id}`)}
            >
              <span className='min-w-0 flex-1 truncate font-medium'>
                {m.title || m.audioFilename || '제목 없음'}
              </span>
              <span className='w-28 shrink-0'>
                <StatusBadge status={m.status} />
              </span>
              <span className='w-16 shrink-0'>
                {formatDuration(m.audioDurationSec)}
              </span>
              <span className='hidden w-40 shrink-0 text-muted-foreground sm:block'>
                {new Date(m.createdAt).toLocaleString('ko-KR')}
              </span>
              <span className='flex w-16 shrink-0 justify-end'>
                <Button
                  variant='ghost'
                  size='sm'
                  className='h-7 w-7 p-0'
                  onClick={(e) => {
                    e.stopPropagation();
                    setShareTarget(m);
                  }}
                  aria-label='공유'
                >
                  <Share2 className='h-4 w-4 text-muted-foreground' />
                </Button>
                <Button
                  variant='ghost'
                  size='sm'
                  className='h-7 w-7 p-0'
                  onClick={(e) => handleDelete(e, m.id)}
                >
                  <Trash2 className='h-4 w-4 text-muted-foreground' />
                </Button>
              </span>
            </div>
          ))
        )}
      </div>

      {/* 공유됨 (Shared with me) — 열람·편집(공유 레벨)만, 삭제·공유설정 불가 */}
      {shared.length > 0 && (
        <div className='mt-2'>
          <h2 className='mb-2 text-sm font-semibold text-muted-foreground'>
            공유됨 (Shared with me)
          </h2>
          <div className='overflow-hidden rounded-lg border'>
            {shared.map((m) => (
              <div
                key={m.id}
                className='flex cursor-pointer items-center gap-3 border-b px-4 py-3 text-sm last:border-b-0 hover:bg-muted/40'
                onClick={() => router.push(`/meeting-minutes/${m.id}`)}
              >
                <span className='min-w-0 flex-1 truncate font-medium'>
                  {m.title || m.audioFilename || '제목 없음'}
                </span>
                <span className='w-28 shrink-0'>
                  <StatusBadge status={m.status} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {shareTarget && (
        <ShareDialog
          open={shareTarget !== null}
          title={shareTarget.title || shareTarget.audioFilename || '회의록'}
          onClose={() => setShareTarget(null)}
          load={() => meetingApi.listShares(shareTarget.id)}
          save={(grants) => meetingApi.setShares(shareTarget.id, grants).then(() => {})}
        />
      )}

      <NewMeetingDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onCreated={refetch}
      />
    </div>
  );
}
