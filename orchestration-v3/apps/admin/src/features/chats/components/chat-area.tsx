import { memo, useEffect, useRef, useState } from 'react';
import {
  type FileAttachment,
  type Message,
  type StreamPhase,
} from '@/types/chat-api';
import {
  Bot,
  BrainCircuit,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  User,
} from 'lucide-react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { chatApi } from '@/api/chat';
import { cn } from '@/lib/utils';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { markdownComponents } from '@/components/markdown-components';

const CopyButton = ({ text }: { text: string }) => {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type='button'
      onClick={copy}
      title='메시지 복사'
      className='flex items-center gap-1 rounded p-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
    >
      {copied ? (
        <Check className='h-3.5 w-3.5 text-green-500' />
      ) : (
        <Copy className='h-3.5 w-3.5' />
      )}
    </button>
  );
};

const downloadInline = (file: FileAttachment) => {
  const byteCharacters = atob(file.data);
  const byteArray = new Uint8Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i++) {
    byteArray[i] = byteCharacters.charCodeAt(i);
  }
  const blob = new Blob([byteArray], { type: file.contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

interface ChatAreaProps {
  messages: Message[];
  isLoading: boolean;
  /** 첫 토큰 이전 서버 진행 단계 (ADR-0011 §5). null이면 표시 안 함. */
  streamPhase?: { phase: StreamPhase; filename?: string | null } | null;
  onOpenArtifact?: (identifier: string) => void;
}

/** 진행 단계 → 사용자 라벨. */
function phaseLabel(phase: StreamPhase, filename?: string | null): string {
  switch (phase) {
    case 'uploading':
      return '파일 업로드 중…';
    case 'extracting':
      return filename ? `문서 분석 중… (${filename})` : '문서 분석 중…';
    case 'thinking':
    default:
      return '답변 생성 중…';
  }
}

/** 단계 라벨 + 바운싱 점 인디케이터. */
const PhaseIndicator = ({ label }: { label: string }) => (
  <div className='flex items-center gap-2 text-sm text-muted-foreground'>
    <span className='flex items-center gap-1'>
      <span className='h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/50 [animation-delay:-0.3s]' />
      <span className='h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/50 [animation-delay:-0.15s]' />
      <span className='h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/50' />
    </span>
    <span>{label}</span>
  </div>
);

const DeepThinkingAccordion = ({
  thoughts,
  isThinking,
}: {
  thoughts: { title: string; content: string }[];
  isThinking: boolean;
}) => {
  const [isOpen, setIsOpen] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-collapse when thinking finishes (answer starts)
  useEffect(() => {
    if (!isThinking) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsOpen(false);
    } else {
      setIsOpen(true);
    }
  }, [isThinking]);

  // Auto-scroll to bottom while thinking
  useEffect(() => {
    if (isThinking && isOpen && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [thoughts, isThinking, isOpen]);

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={setIsOpen}
      className='group mb-2 w-full'
    >
      <CollapsibleTrigger
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-1 py-2 transition-colors',
          isOpen ? 'bg-muted/20' : 'text-muted-foreground hover:bg-muted/10'
        )}
      >
        <div
          className={cn(
            'flex h-5 w-5 items-center justify-center rounded-full',
            isThinking ? 'animate-pulse bg-blue-100 dark:bg-blue-900' : ''
          )}
        >
          {isThinking ? (
            <Loader2 className='h-3 w-3 animate-spin text-blue-600 dark:text-blue-400' />
          ) : (
            <BrainCircuit className='h-3.5 w-3.5' />
          )}
        </div>

        <span
          className={cn(
            'text-sm font-medium',
            isThinking ? 'text-foreground' : 'text-muted-foreground'
          )}
        >
          {isThinking ? 'Thinking...' : 'Thought Process'}
        </span>

        <span className='ml-auto flex items-center gap-1 text-xs text-muted-foreground'>
          {!isThinking && (
            <span className='rounded-full bg-muted px-1.5 py-0.5 text-[10px]'>
              {thoughts.length} steps
            </span>
          )}
          {isOpen ? (
            <ChevronDown className='h-3.5 w-3.5' />
          ) : (
            <ChevronRight className='h-3.5 w-3.5' />
          )}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div
          ref={scrollRef}
          className='custom-scrollbar my-1 ml-2.5 max-h-60 space-y-3 overflow-y-auto border-l-2 border-muted py-2 pr-2 pl-2'
        >
          {thoughts.map((step, index) => (
            <div
              key={index}
              className='animate-in duration-300 fade-in slide-in-from-top-1'
            >
              <div className='mb-1.5 flex items-center gap-2'>
                <CheckCircle2 className='h-3 w-3 text-green-500' />
                <span className='text-xs font-semibold text-foreground/80 first-letter:uppercase'>
                  {step.title}
                </span>
              </div>
              <div className='pl-5 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground opacity-90'>
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={markdownComponents}
                >
                  {step.content}
                </ReactMarkdown>
              </div>
            </div>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};

const AssistantMessage = ({
  content,
  onOpenArtifact,
}: {
  content: string;
  onOpenArtifact?: (identifier: string) => void;
}) => {
  // Preserve the custom `artifact:` scheme — react-markdown's default URL
  // sanitiser strips unknown schemes, which would disable the chip on reload.
  const urlTransform = (url: string) =>
    url.startsWith('artifact:') ? url : defaultUrlTransform(url);

  // Reuse the shared markdown renderer but turn `artifact:<id>` links into
  // clickable chips that reopen the artifact in the canvas.
  const components = {
    ...markdownComponents,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    a: ({ href, children, ...props }: any) => {
      if (typeof href === 'string' && href.startsWith('artifact:')) {
        const id = href.slice('artifact:'.length);
        return (
          <button
            type='button'
            onClick={() => onOpenArtifact?.(id)}
            className='my-1 inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-1 text-sm font-medium text-foreground transition-colors hover:bg-muted'
          >
            {children}
          </button>
        );
      }
      return markdownComponents.a({ href, children, ...props });
    },
  };

  // Regex iteration approach for robustness
  const thoughts: { title: string; content: string }[] = [];
  let answer = '';

  // Match tags like [Deep Thinking - Analysis]
  const tagRegex = /\[Deep Thinking - ([^\]]+)\]/gi;
  let match;
  let lastIndex = 0;
  let currentTitle = '';

  while ((match = tagRegex.exec(content)) !== null) {
    // Content before the current tag
    const segment = content.substring(lastIndex, match.index);

    if (segment) {
      if (currentTitle === 'answer') {
        answer += segment;
      } else if (currentTitle) {
        thoughts.push({ title: currentTitle, content: segment.trim() });
      } else {
        // Before any tag -> Answer (Preamble / Orphan text)
        if (segment.trim()) {
          answer += segment;
        }
      }
    }

    // Update title for the *next* segment
    currentTitle = match[1].trim().toLowerCase();
    lastIndex = tagRegex.lastIndex;
  }

  // Remaining content after last tag
  const remaining = content.substring(lastIndex);
  if (remaining) {
    if (currentTitle === 'answer') {
      answer += remaining;
    } else if (currentTitle) {
      thoughts.push({ title: currentTitle, content: remaining.trim() });
    } else {
      if (remaining.trim()) {
        answer += remaining;
      }
    }
  }

  const hasAnswerTag = /\[Deep Thinking - Answer\]/i.test(content);
  const isThinking = thoughts.length > 0 && !hasAnswerTag;

  // Fallback: If no thoughts and no answer logic triggered, just show content
  if (thoughts.length === 0 && !hasAnswerTag) {
    return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={urlTransform}
        components={components}
      >
        {content}
      </ReactMarkdown>
    );
  }

  return (
    <div className='space-y-2'>
      {thoughts.length > 0 && (
        <DeepThinkingAccordion thoughts={thoughts} isThinking={isThinking} />
      )}
      {(answer || hasAnswerTag) && (
        <div className='animate-in delay-150 duration-700 fade-in'>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            urlTransform={urlTransform}
            components={components}
          >
            {answer}
          </ReactMarkdown>
        </div>
      )}
    </div>
  );
};

export const ChatArea = memo(function ChatArea({
  messages,
  isLoading,
  streamPhase,
  onOpenArtifact,
}: ChatAreaProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  return (
    <div className='flex-1 overflow-y-auto p-4' ref={scrollRef}>
      <div className='flex flex-col gap-4'>
        {messages.map((message, index) => (
          <div
            key={index}
            className={cn(
              'group flex w-full gap-4 rounded-lg p-4',
              message.role === 'user' ? 'bg-muted/50' : 'bg-background'
            )}
          >
            <div className='flex h-8 w-8 shrink-0 items-center justify-center rounded-md border shadow select-none'>
              {message.role === 'user' ? (
                <User className='h-4 w-4' />
              ) : (
                <Bot className='h-4 w-4' />
              )}
            </div>
            <div className='flex-1 overflow-hidden'>
              <p className='mb-1.5 text-xs font-medium text-muted-foreground'>
                {message.role === 'user' ? '나' : 'AI'}
              </p>
              <div className='text-sm break-words'>
                {message.role === 'user' ? (
                  <div className='space-y-2'>
                    <p className='leading-7 whitespace-pre-wrap'>
                      {message.content}
                    </p>

                    {message.files && message.files.length > 0 && (
                      <div className='mt-2 flex flex-wrap gap-2'>
                        {message.files.map((file, i) => (
                          <div
                            key={i}
                            className='flex w-fit max-w-full items-center gap-2 rounded-md border bg-background p-2 text-sm text-muted-foreground'
                          >
                            {file.contentType.startsWith('image/') ? (
                              <ImageIcon className='h-4 w-4 shrink-0' />
                            ) : (
                              <FileText className='h-4 w-4 shrink-0' />
                            )}
                            <span
                              className='max-w-[180px] truncate'
                              title={file.filename}
                            >
                              {file.filename}
                            </span>
                            <button
                              type='button'
                              onClick={() => downloadInline(file)}
                              className='ml-1 transition-colors hover:text-foreground'
                              title='다운로드'
                            >
                              <Download className='h-3.5 w-3.5' />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {message.attachments && message.attachments.length > 0 && (
                      <div className='mt-2 flex flex-wrap gap-2'>
                        {message.attachments.map((att) => (
                          <div
                            key={att.id}
                            className='flex w-fit max-w-full items-center gap-2 rounded-md border bg-background p-2 text-sm text-muted-foreground'
                          >
                            {att.contentType.startsWith('image/') ? (
                              <ImageIcon className='h-4 w-4 shrink-0' />
                            ) : (
                              <FileText className='h-4 w-4 shrink-0' />
                            )}
                            <div className='flex min-w-0 flex-col'>
                              <span
                                className='max-w-[180px] truncate leading-tight'
                                title={att.filename}
                              >
                                {att.filename}
                              </span>
                              <span className='text-xs opacity-60'>
                                {formatBytes(att.fileSize)}
                              </span>
                            </div>
                            <button
                              type='button'
                              onClick={() => chatApi.downloadAttachment(att)}
                              className='ml-1 transition-colors hover:text-foreground'
                              title='다운로드'
                            >
                              <Download className='h-3.5 w-3.5' />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : !message.content &&
                  streamPhase &&
                  index === messages.length - 1 ? (
                  // 빈 assistant 버블(첫 토큰 대기) — 진행 단계 표시.
                  <PhaseIndicator
                    label={phaseLabel(streamPhase.phase, streamPhase.filename)}
                  />
                ) : (
                  <AssistantMessage
                    content={message.content}
                    onOpenArtifact={onOpenArtifact}
                  />
                )}
              </div>
              {message.role === 'assistant' && (
                <div className='mt-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100'>
                  <CopyButton text={message.content} />
                </div>
              )}
            </div>
          </div>
        ))}
        {isLoading && (
          <div className='flex w-full gap-4 rounded-lg bg-background p-4'>
            <div className='flex h-8 w-8 shrink-0 items-center justify-center rounded-md border shadow select-none'>
              <Bot className='h-4 w-4' />
            </div>
            <div className='flex items-center gap-1'>
              <span className='h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/50 [animation-delay:-0.3s]' />
              <span className='h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/50 [animation-delay:-0.15s]' />
              <span className='h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/50' />
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
