'use client';

import * as React from 'react';
import { Loader2, Search } from 'lucide-react';
import { ragApi, type RagSearchResult } from '@/api/rag';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

// 교차-그룹 지식 검색 (ADR-0039 A4b) — 접근 가능한(소유 ∪ 공유) 모든 지식 그룹을 가로질러 검색.
// 챗 사전 주입(단일 그룹)과 별개로, 사용자가 자기 지식 전체에서 스니펫을 찾아보는 용도.
export function KnowledgeSearch() {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<RagSearchResult[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [searched, setSearched] = React.useState(false);

  async function run() {
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    try {
      setResults(await ragApi.searchAccessible(q));
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
      setSearched(true);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type='button'
          className='flex h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-accent'
        >
          <Search className='size-3.5' />
          지식 검색
        </button>
      </DialogTrigger>
      <DialogContent className='flex max-h-[80vh] max-w-xl flex-col'>
        <DialogHeader>
          <DialogTitle>지식 검색</DialogTitle>
          <DialogDescription>
            내가 접근 가능한 모든 지식 그룹에서 검색합니다.
          </DialogDescription>
        </DialogHeader>

        <div className='flex gap-2'>
          <Input
            autoFocus
            placeholder='검색어 입력…'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') run();
            }}
          />
          <Button onClick={run} disabled={loading || !query.trim()}>
            {loading ? <Loader2 className='size-4 animate-spin' /> : '검색'}
          </Button>
        </div>

        <div className='min-h-0 flex-1 space-y-2 overflow-y-auto'>
          {searched && !loading && results.length === 0 && (
            <p className='py-8 text-center text-sm text-muted-foreground'>
              결과가 없습니다.
            </p>
          )}
          {results.map((r) => (
            <div
              key={`${r.docId}-${r.chunkIndex}`}
              className='rounded-md border p-3 text-sm'
            >
              <div className='mb-1 flex items-center gap-2 text-xs text-muted-foreground'>
                <span className='font-medium text-foreground'>
                  {r.filename}
                </span>
                <span>· {r.ragGroup}</span>
                <span className='ml-auto tabular-nums'>
                  {(r.similarity * 100).toFixed(0)}%
                </span>
              </div>
              <p className='line-clamp-3 whitespace-pre-wrap text-muted-foreground'>
                {r.content}
              </p>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
