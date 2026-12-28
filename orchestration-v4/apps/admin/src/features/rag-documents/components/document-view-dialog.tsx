import { Loader2, FileText } from 'lucide-react';
import { type DocumentDetailResponse } from '@/api/rag';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';

interface DocumentViewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  viewDoc: DocumentDetailResponse | null;
  viewLoading: boolean;
  groupNames: Record<string, string>; // group_id → name (ADR-0039)
}

export function DocumentViewDialog({
  isOpen,
  onOpenChange,
  viewDoc,
  viewLoading,
  groupNames,
}: DocumentViewDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className='flex h-[80vh] max-w-3xl flex-col'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <FileText className='h-5 w-5 text-blue-500' />
            {viewDoc ? viewDoc.filename : 'Loading...'}
          </DialogTitle>
          <DialogDescription>
            {viewDoc
              ? `${groupNames[viewDoc.ragGroupId] ?? viewDoc.ragGroupId} / ${viewDoc.ragKey}`
              : 'Fetching content...'}
          </DialogDescription>
        </DialogHeader>
        <div className='flex-1 overflow-hidden rounded-md border bg-muted/30 p-4'>
          {viewLoading ? (
            <div className='flex h-full items-center justify-center'>
              <Loader2 className='h-8 w-8 animate-spin text-muted-foreground' />
            </div>
          ) : (
            <ScrollArea className='h-full w-full'>
              <pre className='p-2 font-mono text-sm whitespace-pre-wrap'>
                {viewDoc?.content || 'No content available'}
              </pre>
            </ScrollArea>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
