'use client';

import { useState, useEffect, useMemo } from 'react';
import { Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  ragApi,
  type DocumentResponse,
  type DocumentDetailResponse,
  type RagGroup,
  type RagKey,
} from '@/api/rag';
import { logger } from '@/lib/logger';
import { useTenantStore } from '@/stores/tenant-store';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { DocumentViewDialog } from './components/document-view-dialog';
import { DocumentsTable } from './components/documents-table';
import { TreePanel, type SelectedNode } from './components/tree-panel';
import { UploadForm } from './components/upload-form';

export default function RagDocuments() {
  const [documents, setDocuments] = useState<DocumentResponse[]>([]);
  const [groups, setGroups] = useState<RagGroup[]>([]);
  const [keys, setKeys] = useState<RagKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [viewDoc, setViewDoc] = useState<DocumentDetailResponse | null>(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);

  const [selected, setSelected] = useState<SelectedNode>({ type: 'all' });
  const [search, setSearch] = useState('');
  const [ragType, setRagType] = useState('');

  // capability 가드 (ADR-0038 §H) — 서버가 rag:manage를 강제(§D)하므로 이건 UX 방어.
  // 캡은 /auth/me로 비동기 로드되므로, 로드 완료(비어있지 않음) 후에만 차단해 flash를 피한다.
  const capabilities = useTenantStore((s) => s.capabilities);
  const canManage = capabilities.includes('rag:manage');
  const capsLoaded = capabilities.length > 0;

  const fetchDocuments = async () => {
    setLoading(true);
    try {
      const docs = await ragApi.getDocuments(undefined, ragType || undefined);
      setDocuments(docs);
    } catch (error) {
      logger.error(error);
      toast.error('문서 목록을 불러오지 못했습니다');
    } finally {
      setLoading(false);
    }
  };

  const fetchGroupsAndKeys = async () => {
    try {
      const [g, k] = await Promise.all([
        ragApi.listGroups(),
        ragApi.listKeys(),
      ]);
      setGroups(g);
      setKeys(k);
    } catch (error) {
      logger.error(error);
    }
  };

  useEffect(() => {
    // rag:manage 보유 시에만 로드(미보유는 서버 403) — 캡 로드 후 1회.
    if (!canManage) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDocuments();
    fetchGroupsAndKeys();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManage]);

  const filteredDocuments = useMemo(() => {
    let docs = documents;
    if (selected.type === 'group')
      docs = docs.filter((d) => d.ragGroupId === selected.groupId);
    if (selected.type === 'index')
      docs = docs.filter((d) => d.ragKey === selected.indexKey);
    if (search)
      docs = docs.filter(
        (d) =>
          d.filename.toLowerCase().includes(search.toLowerCase()) ||
          d.ragKey.includes(search)
      );
    if (ragType) docs = docs.filter((d) => d.ragType === ragType);
    return docs;
  }, [documents, selected, search, ragType]);

  const handleDelete = async (id: number) => {
    if (!confirm('이 문서를 삭제하시겠습니까?')) return;
    setDeletingId(id);
    try {
      await ragApi.deleteDocument(id);
      toast.success('문서가 삭제되었습니다');
      setDocuments((prev) => prev.filter((doc) => doc.id !== id));
    } catch (error) {
      logger.error(error);
      toast.error('문서 삭제에 실패했습니다');
    } finally {
      setDeletingId(null);
    }
  };

  const handleView = async (doc: DocumentResponse) => {
    setViewLoading(true);
    setIsOpen(true);
    try {
      const detail = await ragApi.getDocument(doc.id);
      setViewDoc(detail);
    } catch (error) {
      logger.error(error);
      toast.error('문서 내용을 불러오지 못했습니다');
      setIsOpen(false);
    } finally {
      setViewLoading(false);
    }
  };

  const handleUploadSuccess = () => {
    setIsUploadOpen(false);
    fetchDocuments();
    fetchGroupsAndKeys();
  };

  const uploadDefaults = useMemo(() => {
    if (selected.type === 'group') return { defaultGroup: selected.groupId };
    if (selected.type === 'index')
      return {
        defaultGroup: selected.groupId,
        defaultKey: selected.indexKey,
      };
    return {};
  }, [selected]);

  const groupNames = useMemo(
    () => Object.fromEntries(groups.map((g) => [g.id, g.name])),
    [groups]
  );

  if (capsLoaded && !canManage) {
    return (
      <div className='flex flex-col gap-2 p-4 md:p-8'>
        <h2 className='text-3xl font-bold tracking-tight'>RAG Documents</h2>
        <p className='text-muted-foreground'>
          이 페이지에 접근하려면 &apos;rag:manage&apos; 권한이 필요합니다.
        </p>
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-4 p-4 md:p-8'>
      <div className='flex items-center justify-between'>
        <div>
          <h2 className='text-3xl font-bold tracking-tight'>RAG Documents</h2>
          <p className='text-muted-foreground'>
            업로드된 문서와 지식 베이스를 관리합니다.
          </p>
        </div>
        <Button onClick={() => setIsUploadOpen(true)}>
          <Upload className='mr-2 h-4 w-4' />
          문서 업로드
        </Button>
      </div>

      <div
        className='flex overflow-hidden rounded-lg border'
        style={{ minHeight: '600px' }}
      >
        {/* Left: Tree */}
        <div className='w-56 shrink-0 border-r bg-muted/20'>
          <TreePanel
            groups={groups}
            keys={keys}
            selected={selected}
            onSelect={setSelected}
            onRefresh={fetchGroupsAndKeys}
          />
        </div>

        {/* Right: Documents */}
        <div className='flex min-w-0 flex-1 flex-col gap-3 p-4'>
          <div className='flex items-center gap-2'>
            <Input
              placeholder='파일명 / RAG Key 검색'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className='h-8 w-[220px]'
            />
            <select
              className='flex h-8 w-[160px] items-center rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:ring-1 focus:ring-ring focus:outline-none'
              value={ragType}
              onChange={(e) => setRagType(e.target.value)}
            >
              <option value=''>전체 타입</option>
              <option value='user_isolated'>User Isolated</option>
              <option value='chatbot_shared'>Chatbot Shared</option>
            </select>
            <span className='ml-auto text-sm text-muted-foreground'>
              {filteredDocuments.length}개
            </span>
          </div>

          <DocumentsTable
            documents={filteredDocuments}
            loading={loading}
            deletingId={deletingId}
            onDelete={handleDelete}
            onView={handleView}
            groupNames={groupNames}
          />
        </div>
      </div>

      <DocumentViewDialog
        isOpen={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          if (!open) setViewDoc(null);
        }}
        viewDoc={viewDoc}
        viewLoading={viewLoading}
        groupNames={groupNames}
      />

      <Dialog open={isUploadOpen} onOpenChange={setIsUploadOpen}>
        <DialogContent className='max-w-4xl'>
          <DialogHeader>
            <DialogTitle>문서 업로드</DialogTitle>
            <DialogDescription>
              RAG 지식 베이스에 새 문서를 업로드합니다.
            </DialogDescription>
          </DialogHeader>
          <UploadForm
            onSuccess={handleUploadSuccess}
            groups={groups}
            keys={keys}
            {...uploadDefaults}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
