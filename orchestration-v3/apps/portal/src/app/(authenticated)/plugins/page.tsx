'use client';

import * as React from 'react';
import { toast } from 'sonner';
import {
  Braces,
  Brain,
  Briefcase,
  Check,
  ChevronRight,
  FileText,
  Languages,
  type LucideIcon,
  MessageSquare,
  Pencil,
  Plug,
  Plus,
  Puzzle,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { usePageHeader } from '@/hooks/use-page-header';
import { connectorsApi, type Connector } from '@/api/connectors';
import { skillsApi, type Skill } from '@/api/skills';
import { pluginsApi, type MarketplaceSection, type Plugin, type PluginItem } from '@/api/plugins';

// 플러그인 (ADR-0030) — claude.ai/plugins 참고. 단일 컬럼: 검색 + 전체/카테고리/Skills 필터 칩 +
// 섹션별 2열 컴팩트 행(아이콘·이름·설명·액션). 내 항목(사용자 직접 추가: 커넥터 ADR-0022 / 스킬 ADR-0024) +
// 마켓플레이스(관리자 발행). 플러그인 행 클릭 시 우측 상세 시트(포함 기능·연결).

const ITEM_LABEL: Record<string, string> = {
  connector: '커넥터',
  skill: '스킬',
  rag: '지식',
  tool_policy: '도구 정책',
};
const SKILL_ICONS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  code: Braces,
  document: FileText,
  message: MessageSquare,
  language: Languages,
  brain: Brain,
  business: Briefcase,
};
const ICON_NAMES = Object.keys(SKILL_ICONS);
const COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#8b5cf6'];

function skillIconEl(name: string, color?: string) {
  const Icon = SKILL_ICONS[name] ?? Sparkles;
  return <Icon className="size-5" style={color ? { color } : undefined} />;
}

type Filter = 'all' | 'category' | 'skills';
type AddMode = null | 'connector' | 'skill';

export default function PluginsPage() {
  const [sections, setSections] = React.useState<MarketplaceSection[]>([]);
  const [connectors, setConnectors] = React.useState<Connector[]>([]);
  const [skills, setSkills] = React.useState<Skill[]>([]);
  const [filter, setFilter] = React.useState<Filter>('all');
  const [query, setQuery] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);

  // 추가 폼
  const [addMode, setAddMode] = React.useState<AddMode>(null);
  const [importing, setImporting] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const importRef = React.useRef<HTMLInputElement>(null);
  const [cName, setCName] = React.useState('');
  const [cDesc, setCDesc] = React.useState('');
  const [cUrl, setCUrl] = React.useState('');
  const [cCred, setCCred] = React.useState('');
  const [editingSkill, setEditingSkill] = React.useState<Skill | null>(null);
  const [sName, setSName] = React.useState('');
  const [sDesc, setSDesc] = React.useState('');
  const [sBody, setSBody] = React.useState('');
  const [sIcon, setSIcon] = React.useState('sparkles');
  const [sColor, setSColor] = React.useState(COLORS[0]);
  const [delConn, setDelConn] = React.useState<Connector | null>(null);
  const [delSkill, setDelSkill] = React.useState<Skill | null>(null);

  // 상세 시트
  const [detail, setDetail] = React.useState<Plugin | null>(null);
  const [detailItems, setDetailItems] = React.useState<PluginItem[]>([]);

  const load = React.useCallback(async () => {
    try {
      const [secs, cs, ss] = await Promise.all([
        pluginsApi.marketplace(),
        connectorsApi.list(),
        skillsApi.list(),
      ]);
      setSections(secs);
      setConnectors(cs);
      setSkills(ss);
    } catch {
      toast.error('플러그인 정보를 불러오지 못했습니다.');
    }
  }, []);
  React.useEffect(() => {
    load();
  }, [load]);

  usePageHeader({ title: '플러그인' }, []);

  const categories = sections.map((s) => s.category).filter((c): c is NonNullable<typeof c> => !!c);
  const allPlugins = sections.flatMap((s) => s.plugins);
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? '기타';
  const q = query.trim().toLowerCase();
  const match = (name: string, desc?: string | null) =>
    !q || name.toLowerCase().includes(q) || (desc ?? '').toLowerCase().includes(q);

  const mktPlugins = allPlugins.filter((p) => match(p.name, p.description));
  const myConnectors = connectors.filter((c) => match(c.name, c.description));
  const mySkills = skills.filter((s) => match(s.name, s.description));

  // ── 액션 ─────────────────────────────────────────────────────────────
  function patchPlugin(id: string, next: Partial<Plugin>) {
    setSections((prev) =>
      prev.map((s) => ({ ...s, plugins: s.plugins.map((p) => (p.id === id ? { ...p, ...next } : p)) }))
    );
    setDetail((d) => (d && d.id === id ? { ...d, ...next } : d));
  }
  async function openDetail(p: Plugin) {
    setDetail(p);
    setDetailItems([]);
    try {
      setDetailItems((await pluginsApi.detail(p.id)).items);
    } catch {
      /* 기본 정보만 */
    }
  }
  async function connect(p: Plugin) {
    setBusy(p.id);
    try {
      await pluginsApi.install(p.id);
      patchPlugin(p.id, { installed: true });
      toast.success(`"${p.name}"을(를) 연결했습니다.`);
    } catch {
      toast.error('연결에 실패했습니다.');
    } finally {
      setBusy(null);
    }
  }
  async function disconnect(p: Plugin) {
    setBusy(p.id);
    try {
      await pluginsApi.uninstall(p.id);
      patchPlugin(p.id, { installed: false });
    } catch {
      toast.error('연결 해제에 실패했습니다.');
    } finally {
      setBusy(null);
    }
  }

  function openConnector() {
    setCName('');
    setCDesc('');
    setCUrl('');
    setCCred('');
    setAddMode('connector');
  }
  function openSkill(s: Skill | null) {
    setEditingSkill(s);
    setSName(s?.name ?? '');
    setSDesc(s?.description ?? '');
    setSBody(s?.body ?? '');
    setSIcon(s?.icon ?? 'sparkles');
    setSColor(s?.color ?? COLORS[0]);
    setAddMode('skill');
  }
  function closeForm() {
    setAddMode(null);
    setEditingSkill(null);
  }
  async function saveConnector() {
    if (!cName.trim() || !cUrl.trim()) {
      toast.error('이름과 MCP URL은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const c = await connectorsApi.create({
        name: cName.trim(),
        description: cDesc.trim() || undefined,
        mcp_url: cUrl.trim(),
        credential_ref: cCred.trim() || undefined,
      });
      setConnectors((prev) => [c, ...prev]);
      closeForm();
      toast.success('MCP 커넥터를 추가했습니다.');
    } catch {
      toast.error('추가에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }
  async function saveSkill() {
    if (!sName.trim() || !sBody.trim()) {
      toast.error('이름과 지침 본문은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: sName.trim(),
        description: sDesc.trim() || undefined,
        body: sBody.trim(),
        icon: sIcon,
        color: sColor,
      };
      if (editingSkill) {
        const u = await skillsApi.update(editingSkill.id, payload);
        setSkills((prev) => prev.map((s) => (s.id === u.id ? u : s)));
      } else {
        const created = await skillsApi.create(payload);
        setSkills((prev) => [created, ...prev]);
      }
      closeForm();
      toast.success('스킬을 저장했습니다.');
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }
  async function removeConnector(id: string) {
    try {
      await connectorsApi.remove(id);
      setConnectors((prev) => prev.filter((c) => c.id !== id));
    } catch {
      toast.error('연결 해제에 실패했습니다.');
    }
  }
  async function removeSkill(id: string) {
    try {
      await skillsApi.remove(id);
      setSkills((prev) => prev.filter((s) => s.id !== id));
    } catch {
      toast.error('삭제하지 못했습니다.');
    }
  }
  async function onImport(files: FileList | null) {
    if (!files || files.length === 0) return;
    setImporting(true);
    try {
      for (const f of Array.from(files)) {
        const created = await skillsApi.importFile(f);
        setSkills((prev) => [created, ...prev]);
      }
      toast.success('스킬을 가져왔습니다.');
    } catch {
      toast.error('가져오기에 실패했습니다. (SKILL.md · .md · .txt · .zip만 지원)');
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = '';
    }
  }

  // ── 렌더 ─────────────────────────────────────────────────────────────
  const showMine = filter === 'all';
  const showMarket = filter === 'all' || filter === 'category';
  const showSkills = filter === 'skills';

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <input
        ref={importRef}
        type="file"
        multiple
        accept=".md,.txt,.zip,text/markdown,text/plain,application/zip"
        className="hidden"
        onChange={(e) => onImport(e.target.files)}
      />
      <div className="mx-auto max-w-4xl p-6">
        {/* 검색 + 필터 칩 */}
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="플러그인·스킬 검색…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex gap-2">
            <Chip active={filter === 'all'} onClick={() => setFilter('all')}>
              전체
            </Chip>
            <Chip active={filter === 'category'} onClick={() => setFilter('category')}>
              카테고리
            </Chip>
            <Chip active={filter === 'skills'} onClick={() => setFilter('skills')}>
              Skills
            </Chip>
          </div>
        </div>

        {/* 추가 폼 (커넥터/스킬) */}
        {addMode === 'connector' && (
          <FormCard title="MCP 커넥터 추가">
            <Input placeholder="이름" value={cName} onChange={(e) => setCName(e.target.value)} />
            <Input placeholder="설명 (선택)" value={cDesc} onChange={(e) => setCDesc(e.target.value)} />
            <Input
              placeholder="MCP URL (예: http://mcp-server/mcp)"
              value={cUrl}
              onChange={(e) => setCUrl(e.target.value)}
            />
            <Input
              placeholder="API 키 참조 (sk-… 선택)"
              value={cCred}
              onChange={(e) => setCCred(e.target.value)}
            />
            <FormActions onCancel={closeForm} onSave={saveConnector} saving={saving} saveLabel="추가" />
          </FormCard>
        )}
        {addMode === 'skill' && (
          <FormCard title={editingSkill ? '스킬 편집' : '스킬 추가'}>
            <Input placeholder="이름" value={sName} onChange={(e) => setSName(e.target.value)} />
            <Input placeholder="설명 (선택)" value={sDesc} onChange={(e) => setSDesc(e.target.value)} />
            <Textarea
              placeholder="지침 본문 — 예: '항상 정중한 비즈니스 톤으로 답하라.'"
              rows={5}
              value={sBody}
              onChange={(e) => setSBody(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">아이콘</span>
                {ICON_NAMES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setSIcon(n)}
                    aria-label={n}
                    className={`rounded-md border p-1.5 transition hover:bg-accent ${
                      sIcon === n ? 'border-ring bg-accent' : 'border-transparent'
                    }`}
                  >
                    {skillIconEl(n, sColor)}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">색상</span>
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setSColor(c)}
                    aria-label={c}
                    className={`size-5 rounded-full transition ${
                      sColor === c ? 'ring-2 ring-offset-2 ring-offset-card' : ''
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <FormActions onCancel={closeForm} onSave={saveSkill} saving={saving} saveLabel="저장" />
          </FormCard>
        )}

        {/* 내 항목 */}
        {showMine && (
          <Section
            title="내 항목"
            action={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" disabled={importing}>
                    <Plus /> 추가
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={openConnector}>
                    <Plug className="size-4" /> MCP 커넥터
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openSkill(null)}>
                    <Sparkles className="size-4" /> 스킬
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => importRef.current?.click()}>
                    <Upload className="size-4" /> 스킬 파일 가져오기
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          >
            {myConnectors.length + mySkills.length === 0 ? (
              <EmptyHint>직접 추가한 커넥터·스킬이 여기에 표시됩니다. &ldquo;추가&rdquo;로 시작하세요.</EmptyHint>
            ) : (
              <Grid>
                {myConnectors.map((c) => (
                  <Row
                    key={c.id}
                    icon={<Plug className="size-5" />}
                    color={c.enabled ? '#6366f1' : '#9ca3af'}
                    name={c.name}
                    desc={c.mcp_url}
                    trailing={
                      <Button size="sm" variant="ghost" onClick={() => setDelConn(c)} aria-label="연결 해제">
                        <Wrench className="size-4" />
                      </Button>
                    }
                  />
                ))}
                {mySkills.map((s) => (
                  <Row
                    key={s.id}
                    icon={skillIconEl(s.icon, s.color)}
                    color={s.color}
                    name={s.name}
                    desc={s.description || '지침 프리셋'}
                    trailing={
                      <>
                        <Button size="sm" variant="ghost" onClick={() => openSkill(s)} aria-label="편집">
                          <Pencil className="size-4" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDelSkill(s)} aria-label="삭제">
                          <Trash2 className="size-4" />
                        </Button>
                      </>
                    }
                  />
                ))}
              </Grid>
            )}
          </Section>
        )}

        {/* 마켓플레이스 (전체: 평면 · 카테고리: 섹션별) */}
        {showMarket && filter === 'all' && (
          <Section
            title="마켓플레이스"
            action={
              categories.length > 0 ? (
                <button
                  onClick={() => setFilter('category')}
                  className="flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  카테고리별 보기 <ChevronRight className="size-3.5" />
                </button>
              ) : undefined
            }
          >
            {mktPlugins.length === 0 ? (
              <EmptyHint>발행된 플러그인이 없습니다. 관리자가 발행하면 여기에 표시됩니다.</EmptyHint>
            ) : (
              <Grid>
                {mktPlugins.map((p) => (
                  <PluginRow key={p.id} p={p} catName={catName(p.category_id)} onClick={() => openDetail(p)} />
                ))}
              </Grid>
            )}
          </Section>
        )}
        {showMarket &&
          filter === 'category' &&
          sections.map((s) => {
            const plugins = s.plugins.filter((p) => match(p.name, p.description));
            if (plugins.length === 0) return null;
            return (
              <Section key={s.category?.id ?? 'uncat'} title={s.category?.name ?? '기타'}>
                <Grid>
                  {plugins.map((p) => (
                    <PluginRow
                      key={p.id}
                      p={p}
                      catName={catName(p.category_id)}
                      onClick={() => openDetail(p)}
                    />
                  ))}
                </Grid>
              </Section>
            );
          })}

        {/* Skills 전용 */}
        {showSkills && (
          <Section
            title="Skills"
            action={
              <Button size="sm" variant="outline" onClick={() => openSkill(null)}>
                <Plus /> 스킬
              </Button>
            }
          >
            {mySkills.length === 0 ? (
              <EmptyHint>아직 스킬이 없습니다. &ldquo;스킬&rdquo;로 만들거나 파일을 가져오세요.</EmptyHint>
            ) : (
              <Grid>
                {mySkills.map((s) => (
                  <Row
                    key={s.id}
                    icon={skillIconEl(s.icon, s.color)}
                    color={s.color}
                    name={s.name}
                    desc={s.description || '지침 프리셋'}
                    trailing={
                      <>
                        <Button size="sm" variant="ghost" onClick={() => openSkill(s)} aria-label="편집">
                          <Pencil className="size-4" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDelSkill(s)} aria-label="삭제">
                          <Trash2 className="size-4" />
                        </Button>
                      </>
                    }
                  />
                ))}
              </Grid>
            )}
          </Section>
        )}
      </div>

      {/* 상세 시트 */}
      <Sheet open={detail !== null} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent side="right" className="overflow-y-auto">
          {detail && (
            <div className="flex h-full flex-col gap-4 p-6">
              <div className="flex items-start gap-3">
                <span
                  className="flex size-12 shrink-0 items-center justify-center rounded-xl"
                  style={{ backgroundColor: `${detail.color}1a`, color: detail.color }}
                >
                  <Puzzle className="size-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate">{detail.name}</SheetTitle>
                  <div className="text-xs text-muted-foreground">
                    {catName(detail.category_id)} · v{detail.version}
                  </div>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">{detail.description || '설명 없음'}</p>
              <div>
                <div className="mb-2 text-xs font-semibold text-muted-foreground">포함 기능</div>
                {detailItems.length === 0 ? (
                  <p className="text-xs text-muted-foreground">번들 구성 없음</p>
                ) : (
                  <ul className="space-y-1.5">
                    {detailItems.map((it) => (
                      <li key={it.id} className="flex items-center gap-2 text-sm">
                        {it.item_type === 'skill' ? (
                          <Sparkles className="size-4 text-muted-foreground" />
                        ) : (
                          <Plug className="size-4 text-muted-foreground" />
                        )}
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {ITEM_LABEL[it.item_type] ?? it.item_type}
                        </span>
                        <span className="truncate text-muted-foreground">
                          {it.ref_id || (it.config?.tool as string) || '—'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="mt-auto">
                {detail.installed ? (
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={busy === detail.id}
                    onClick={() => disconnect(detail)}
                  >
                    연결 해제
                  </Button>
                ) : (
                  <Button className="w-full" disabled={busy === detail.id} onClick={() => connect(detail)}>
                    연결
                  </Button>
                )}
                <p className="mt-2 text-center text-[11px] text-muted-foreground">
                  외부 도구는 챗에서 실행 전 승인(HITL)을 거칩니다.
                </p>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* 삭제 확인 */}
      <AlertDialog open={delConn !== null} onOpenChange={(o) => !o && setDelConn(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>연결을 해제할까요?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{delConn?.name}&rdquo; 커넥터 연결이 해제됩니다. 다시 추가할 수 있습니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (delConn) removeConnector(delConn.id);
                setDelConn(null);
              }}
            >
              연결 해제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={delSkill !== null} onOpenChange={(o) => !o && setDelSkill(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>스킬을 삭제할까요?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{delSkill?.name}&rdquo; 스킬이 영구 삭제됩니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (delSkill) removeSkill(delSkill.id);
                setDelSkill(null);
              }}
            >
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── 프레젠테이션 헬퍼 ─────────────────────────────────────────────────────
function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-2 sm:grid-cols-2">{children}</div>;
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function Row({
  icon,
  color,
  name,
  desc,
  trailing,
  onClick,
  badge,
}: {
  icon: React.ReactNode;
  color: string;
  name: string;
  desc?: string;
  trailing?: React.ReactNode;
  onClick?: () => void;
  badge?: React.ReactNode;
}) {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={`flex items-center gap-3 rounded-lg border border-border bg-card p-3 transition ${
        onClick ? 'cursor-pointer hover:border-ring hover:shadow-sm' : ''
      }`}
    >
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg"
        style={{ backgroundColor: `${color}1a`, color }}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <span className="truncate text-sm font-medium">{name}</span>
          {badge}
        </div>
        {desc && <div className="truncate text-xs text-muted-foreground">{desc}</div>}
      </div>
      {trailing && <div className="flex shrink-0 items-center gap-0.5">{trailing}</div>}
    </div>
  );
}

function PluginRow({ p, catName, onClick }: { p: Plugin; catName: string; onClick: () => void }) {
  return (
    <Row
      icon={<Puzzle className="size-5" />}
      color={p.color}
      name={p.name}
      desc={p.description || catName}
      onClick={onClick}
      badge={p.installed ? <Check className="size-3.5 text-emerald-600" aria-label="연결됨" /> : undefined}
      trailing={<ChevronRight className="size-4 text-muted-foreground" />}
    />
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs transition ${
        active
          ? 'border-ring bg-accent font-medium text-accent-foreground'
          : 'border-border text-muted-foreground hover:bg-accent/50'
      }`}
    >
      {children}
    </button>
  );
}

function FormCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-6 space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="text-sm font-medium">{title}</div>
      {children}
    </div>
  );
}

function FormActions({
  onCancel,
  onSave,
  saving,
  saveLabel,
}: {
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  saveLabel: string;
}) {
  return (
    <div className="flex justify-end gap-2">
      <Button variant="outline" onClick={onCancel} disabled={saving}>
        취소
      </Button>
      <Button onClick={onSave} disabled={saving}>
        {saveLabel}
      </Button>
    </div>
  );
}
