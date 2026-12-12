import type { Segment } from '@/api/meetings';
import { formatTimestamp, speakerColor } from './lib';

export function TranscriptTimeline({ segments }: { segments: Segment[] }) {
  if (segments.length === 0) {
    return (
      <p className='p-4 text-sm text-muted-foreground'>전사 내용이 없습니다.</p>
    );
  }
  return (
    <div className='h-[calc(100vh-16rem)] overflow-y-auto'>
      <div className='space-y-4 p-4'>
        {segments.map((s) => {
          const speaker = s.speakerName || s.speakerLabel;
          return (
            <div key={s.seq} className='space-y-1'>
              <div className='flex items-center gap-2'>
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${speakerColor(s.speakerLabel)}`}
                >
                  {speaker}
                </span>
                <span className='text-xs text-muted-foreground'>
                  {formatTimestamp(s.startMs)}
                </span>
              </div>
              <p className='text-sm leading-relaxed'>{s.text}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
