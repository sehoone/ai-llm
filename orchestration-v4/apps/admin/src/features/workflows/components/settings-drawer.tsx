'use client';

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from 'react';
import {
  X,
  Copy,
  Plus,
  Trash2,
  Loader2,
  RefreshCw,
  ExternalLink,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  workflowApi,
  type Workflow,
  type WorkflowSchedule,
  type WorkflowEndpoint,
} from '@/api/workflows';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface SettingsDrawerProps {
  open: boolean;
  workflow: Workflow | null;
  onClose: () => void;
  onWebhookChange: (token: string | null) => void;
  className?: string;
}

export function SettingsDrawer({
  open,
  workflow,
  onClose,
  onWebhookChange,
  className,
}: SettingsDrawerProps) {
  const [webhookLoading, setWebhookLoading] = useState(false);
  const [schedules, setSchedules] = useState<WorkflowSchedule[]>([]);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  const [newCron, setNewCron] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [addingSchedule, setAddingSchedule] = useState(false);

  const [endpoints, setEndpoints] = useState<WorkflowEndpoint[]>([]);
  const [endpointsLoading, setEndpointsLoading] = useState(false);
  const [newEpPath, setNewEpPath] = useState('');
  const [newEpMethod, setNewEpMethod] = useState('POST');
  const [newEpDesc, setNewEpDesc] = useState('');
  const [addingEndpoint, setAddingEndpoint] = useState(false);

  // effect보다 먼저 선언 — 선언 전 참조(react-hooks/immutability) 방지
  const loadSchedules = async () => {
    if (!workflow) return;
    setSchedulesLoading(true);
    try {
      const data = await workflowApi.listSchedules(workflow.id);
      setSchedules(data);
    } catch {
      toast.error('스케줄 목록 로드 실패');
    } finally {
      setSchedulesLoading(false);
    }
  };

  const loadEndpoints = async () => {
    if (!workflow) return;
    setEndpointsLoading(true);
    try {
      const data = await workflowApi.listEndpoints(workflow.id);
      setEndpoints(data);
    } catch {
      toast.error('엔드포인트 목록 로드 실패');
    } finally {
      setEndpointsLoading(false);
    }
  };

  useEffect(() => {
    // 드로어가 열릴 때 로드 — 의도된 패턴(향후 react-query 전환 대상)
    if (open && workflow) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadSchedules();

      loadEndpoints();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workflow?.id]);

  const handleAddEndpoint = async () => {
    if (!workflow || !newEpPath.trim()) return;
    setAddingEndpoint(true);
    try {
      const ep = await workflowApi.createEndpoint(workflow.id, {
        path: newEpPath.trim(),
        method: newEpMethod,
        description: newEpDesc,
      });
      setEndpoints((prev) => [ep, ...prev]);
      setNewEpPath('');
      setNewEpDesc('');
      toast.success('엔드포인트 생성됨');
    } catch (err: any) {
      toast.error(err?.response?.data?.detail ?? '엔드포인트 생성 실패');
    } finally {
      setAddingEndpoint(false);
    }
  };

  const handleToggleEndpoint = async (ep: WorkflowEndpoint) => {
    if (!workflow) return;
    try {
      const updated = await workflowApi.updateEndpoint(workflow.id, ep.id, {
        isActive: !ep.isActive,
      });
      setEndpoints((prev) => prev.map((x) => (x.id === ep.id ? updated : x)));
    } catch {
      toast.error('엔드포인트 수정 실패');
    }
  };

  const handleDeleteEndpoint = async (ep: WorkflowEndpoint) => {
    if (!workflow) return;
    try {
      await workflowApi.deleteEndpoint(workflow.id, ep.id);
      setEndpoints((prev) => prev.filter((x) => x.id !== ep.id));
      toast.success('엔드포인트 삭제됨');
    } catch {
      toast.error('엔드포인트 삭제 실패');
    }
  };

  const handleWebhook = async (action: 'generate' | 'revoke') => {
    if (!workflow) return;
    setWebhookLoading(true);
    try {
      const { webhookToken } = await workflowApi.manageWebhook(
        workflow.id,
        action
      );
      onWebhookChange(webhookToken);
      toast.success(
        action === 'generate' ? 'Webhook 생성됨' : 'Webhook 삭제됨'
      );
    } catch {
      toast.error('Webhook 처리 실패');
    } finally {
      setWebhookLoading(false);
    }
  };

  const handleAddSchedule = async () => {
    if (!workflow || !newCron.trim()) return;
    setAddingSchedule(true);
    try {
      const s = await workflowApi.createSchedule(workflow.id, {
        label: newLabel,
        cronExpr: newCron.trim(),
        inputData: {},
      });
      setSchedules((prev) => [s, ...prev]);
      setNewCron('');
      setNewLabel('');
      toast.success('스케줄 생성됨');
    } catch {
      toast.error('스케줄 생성 실패');
    } finally {
      setAddingSchedule(false);
    }
  };

  const handleToggleSchedule = async (s: WorkflowSchedule) => {
    if (!workflow) return;
    try {
      const updated = await workflowApi.updateSchedule(workflow.id, s.id, {
        isActive: !s.isActive,
      });
      setSchedules((prev) => prev.map((x) => (x.id === s.id ? updated : x)));
    } catch {
      toast.error('스케줄 수정 실패');
    }
  };

  const handleDeleteSchedule = async (s: WorkflowSchedule) => {
    if (!workflow) return;
    try {
      await workflowApi.deleteSchedule(workflow.id, s.id);
      setSchedules((prev) => prev.filter((x) => x.id !== s.id));
      toast.success('스케줄 삭제됨');
    } catch {
      toast.error('스케줄 삭제 실패');
    }
  };

  const webhookUrl = workflow?.webhookToken
    ? `${process.env.NEXT_PUBLIC_API_URL ?? ''}/api/v1/webhooks/${workflow.webhookToken}`
    : null;

  return (
    <div
      className={cn(
        'fixed inset-y-0 right-0 z-50 flex flex-col border-l bg-background shadow-xl transition-transform duration-300',
        open ? 'translate-x-0' : 'translate-x-full',
        className
      )}
    >
      {/* Header */}
      <div className='flex shrink-0 items-center justify-between border-b px-5 py-4'>
        <p className='text-sm font-semibold'>워크플로우 설정</p>
        <Button
          variant='ghost'
          size='icon'
          className='h-7 w-7'
          onClick={onClose}
        >
          <X className='h-4 w-4' />
        </Button>
      </div>

      {!workflow ? (
        <div className='flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground'>
          워크플로우를 먼저 저장하세요
        </div>
      ) : (
        <div className='flex-1 space-y-8 overflow-y-auto p-5'>
          {/* ── Webhook ────────────────────────────────────────────────────── */}
          <section className='space-y-3'>
            <div className='flex items-center gap-2'>
              <ExternalLink className='h-4 w-4 text-muted-foreground' />
              <p className='text-sm font-semibold'>Webhook 트리거</p>
              {workflow.webhookToken && (
                <Badge variant='secondary' className='text-[10px]'>
                  활성
                </Badge>
              )}
            </div>
            <p className='text-[12px] text-muted-foreground'>
              외부에서 HTTP POST 요청으로 워크플로우를 실행합니다. 발행된
              워크플로우에서만 동작합니다.
            </p>

            {webhookUrl && (
              <div className='flex items-center gap-2'>
                <Input
                  value={webhookUrl}
                  readOnly
                  className='h-7 flex-1 bg-muted font-mono text-[11px]'
                />
                <Button
                  size='icon'
                  variant='ghost'
                  className='h-7 w-7 shrink-0'
                  onClick={() => {
                    navigator.clipboard.writeText(webhookUrl);
                    toast.success('복사됨');
                  }}
                >
                  <Copy className='h-3.5 w-3.5' />
                </Button>
              </div>
            )}

            <div className='flex gap-2'>
              {!workflow.webhookToken ? (
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => handleWebhook('generate')}
                  disabled={webhookLoading}
                  className='text-xs'
                >
                  {webhookLoading ? (
                    <Loader2 className='mr-1 h-3 w-3 animate-spin' />
                  ) : (
                    <Plus className='mr-1 h-3 w-3' />
                  )}
                  Webhook 생성
                </Button>
              ) : (
                <>
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => handleWebhook('generate')}
                    disabled={webhookLoading}
                    className='text-xs'
                  >
                    {webhookLoading ? (
                      <Loader2 className='mr-1 h-3 w-3 animate-spin' />
                    ) : (
                      <RefreshCw className='mr-1 h-3 w-3' />
                    )}
                    재생성
                  </Button>
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => handleWebhook('revoke')}
                    disabled={webhookLoading}
                    className='text-xs text-destructive hover:text-destructive'
                  >
                    삭제
                  </Button>
                </>
              )}
            </div>

            {webhookUrl && (
              <div className='space-y-1 rounded-lg bg-muted/50 p-3 text-[11px] text-muted-foreground'>
                <p className='font-semibold'>예시:</p>
                <pre className='break-all whitespace-pre-wrap'>{`curl -X POST "${webhookUrl}" \\
  -H "Content-Type: application/json" \\
  -d '{"inputData": {"key": "value"}}'`}</pre>
              </div>
            )}
          </section>

          <div className='border-t' />

          {/* ── Schedules ──────────────────────────────────────────────────── */}
          <section className='space-y-3'>
            <p className='text-sm font-semibold'>스케줄 트리거</p>
            <p className='text-[12px] text-muted-foreground'>
              Cron 표현식으로 주기적 실행을 예약합니다 (UTC 기준).
            </p>

            {/* Add new schedule */}
            <div className='space-y-2 rounded-lg border bg-muted/30 p-3'>
              <p className='text-[11px] font-semibold text-muted-foreground'>
                새 스케줄
              </p>
              <Input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder='라벨 (선택)'
                className='h-7 text-xs'
              />
              <div className='flex gap-2'>
                <Input
                  value={newCron}
                  onChange={(e) => setNewCron(e.target.value)}
                  placeholder='0 9 * * 1-5'
                  className='h-7 flex-1 font-mono text-xs'
                />
                <Button
                  size='sm'
                  className='h-7 px-3 text-xs'
                  onClick={handleAddSchedule}
                  disabled={addingSchedule || !newCron.trim()}
                >
                  {addingSchedule ? (
                    <Loader2 className='h-3 w-3 animate-spin' />
                  ) : (
                    <Plus className='h-3 w-3' />
                  )}
                </Button>
              </div>
              <p className='text-[10px] text-muted-foreground'>
                분 시 일 월 요일 — 예:{' '}
                <span className='font-mono'>0 9 * * 1-5</span> (평일 오전 9시)
              </p>
            </div>

            {/* Schedule list */}
            {schedulesLoading && (
              <div className='flex justify-center py-4'>
                <Loader2 className='h-4 w-4 animate-spin text-muted-foreground' />
              </div>
            )}
            {!schedulesLoading && schedules.length === 0 && (
              <p className='py-3 text-center text-[12px] text-muted-foreground'>
                스케줄 없음
              </p>
            )}
            {schedules.map((s) => (
              <div
                key={s.id}
                className='flex items-center gap-3 rounded-lg border p-3'
              >
                <div className='min-w-0 flex-1'>
                  {s.label && (
                    <p className='truncate text-xs font-medium'>{s.label}</p>
                  )}
                  <p className='font-mono text-[11px] text-muted-foreground'>
                    {s.cronExpr}
                  </p>
                </div>
                <label className='flex shrink-0 cursor-pointer items-center gap-1.5'>
                  <input
                    type='checkbox'
                    checked={s.isActive}
                    onChange={() => handleToggleSchedule(s)}
                    className='h-3.5 w-3.5'
                  />
                  <span className='text-[11px] text-muted-foreground'>
                    {s.isActive ? '활성' : '비활성'}
                  </span>
                </label>
                <Button
                  size='icon'
                  variant='ghost'
                  className='h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive'
                  onClick={() => handleDeleteSchedule(s)}
                >
                  <Trash2 className='h-3 w-3' />
                </Button>
              </div>
            ))}
          </section>

          <div className='border-t' />

          {/* ── Dynamic API Endpoints ───────────────────────────────────────── */}
          <section className='space-y-3'>
            <div className='flex items-center gap-2'>
              <Zap className='h-4 w-4 text-muted-foreground' />
              <p className='text-sm font-semibold'>동적 API 엔드포인트</p>
            </div>
            <p className='text-[12px] text-muted-foreground'>
              커스텀 경로로 이 워크플로우를 HTTP API로 노출합니다.
              <br />
              prefix: <span className='font-mono'>/api/v1/run/</span>
            </p>

            {!workflow.isPublished && (
              <div className='rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-600 dark:bg-amber-950/30 dark:text-amber-400'>
                발행되지 않은 워크플로우는 JWT 인증이 필요합니다.
              </div>
            )}

            {/* Add form */}
            <div className='space-y-2 rounded-lg border bg-muted/30 p-3'>
              <p className='text-[11px] font-semibold text-muted-foreground'>
                새 엔드포인트
              </p>
              <div className='flex gap-2'>
                <Select value={newEpMethod} onValueChange={setNewEpMethod}>
                  <SelectTrigger className='h-7 w-24 text-xs'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                      <SelectItem key={m} value={m} className='text-xs'>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={newEpPath}
                  onChange={(e) => setNewEpPath(e.target.value)}
                  placeholder='my-api/summarize'
                  className='h-7 flex-1 font-mono text-xs'
                />
              </div>
              <Input
                value={newEpDesc}
                onChange={(e) => setNewEpDesc(e.target.value)}
                placeholder='설명 (선택)'
                className='h-7 text-xs'
              />
              <Button
                size='sm'
                className='h-7 w-full text-xs'
                onClick={handleAddEndpoint}
                disabled={addingEndpoint || !newEpPath.trim()}
              >
                {addingEndpoint ? (
                  <Loader2 className='mr-1 h-3 w-3 animate-spin' />
                ) : (
                  <Plus className='mr-1 h-3 w-3' />
                )}
                엔드포인트 추가
              </Button>
            </div>

            {/* Endpoint list */}
            {endpointsLoading && (
              <div className='flex justify-center py-4'>
                <Loader2 className='h-4 w-4 animate-spin text-muted-foreground' />
              </div>
            )}
            {!endpointsLoading && endpoints.length === 0 && (
              <p className='py-3 text-center text-[12px] text-muted-foreground'>
                엔드포인트 없음
              </p>
            )}
            {endpoints.map((ep) => {
              const fullUrl = `${process.env.NEXT_PUBLIC_API_URL ?? ''}/api/v1/run/${ep.path}`;
              return (
                <div key={ep.id} className='space-y-2 rounded-lg border p-3'>
                  <div className='flex items-center gap-2'>
                    <Badge
                      variant='outline'
                      className={cn(
                        'shrink-0 px-1.5 font-mono text-[10px]',
                        ep.method === 'GET' &&
                          'border-green-300 text-green-600',
                        ep.method === 'POST' && 'border-blue-300 text-blue-600',
                        ep.method === 'PUT' &&
                          'border-orange-300 text-orange-600',
                        ep.method === 'PATCH' &&
                          'border-purple-300 text-purple-600',
                        ep.method === 'DELETE' && 'border-red-300 text-red-600'
                      )}
                    >
                      {ep.method}
                    </Badge>
                    <span className='flex-1 truncate font-mono text-[11px]'>
                      /run/{ep.path}
                    </span>
                    <Button
                      size='icon'
                      variant='ghost'
                      className='h-6 w-6 shrink-0'
                      onClick={() => {
                        navigator.clipboard.writeText(fullUrl);
                        toast.success('복사됨');
                      }}
                    >
                      <Copy className='h-3 w-3' />
                    </Button>
                    <Button
                      size='icon'
                      variant='ghost'
                      className='h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive'
                      onClick={() => handleDeleteEndpoint(ep)}
                    >
                      <Trash2 className='h-3 w-3' />
                    </Button>
                  </div>
                  {ep.description && (
                    <p className='text-[11px] text-muted-foreground'>
                      {ep.description}
                    </p>
                  )}
                  <div className='flex items-center justify-between'>
                    <label className='flex cursor-pointer items-center gap-1.5'>
                      <input
                        type='checkbox'
                        checked={ep.isActive}
                        onChange={() => handleToggleEndpoint(ep)}
                        className='h-3.5 w-3.5'
                      />
                      <span className='text-[11px] text-muted-foreground'>
                        {ep.isActive ? '활성' : '비활성'}
                      </span>
                    </label>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}
    </div>
  );
}
