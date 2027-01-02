'use client';

import * as React from 'react';
import {
  ChevronRight,
  Pencil,
  Plug,
  Plus,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { connectorsApi, type Connector } from '@/api/connectors';
import {
  pluginsApi,
  type MarketplaceSection,
  type Plugin,
} from '@/api/plugins';
import { skillsApi, type Skill } from '@/api/skills';
import { usePageHeader } from '@/hooks/use-page-header';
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
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ShareDialog } from '@/components/share-dialog';
import { AddConnectorForm } from '@/components/plugins/add-connector-form';
import { PluginDetailSheet } from '@/components/plugins/plugin-detail-sheet';
import { SkillForm } from '@/components/plugins/skill-form';
import {
  Chip,
  EmptyHint,
  Grid,
  PluginRow,
  Row,
  Section,
  skillIconEl,
} from '@/components/plugins/ui';

// 플러그인 (ADR-0030) — claude.ai/plugins 참고. 단일 컬럼: 검색 + 전체/카테고리/Skills 필터 칩 +
// 섹션별 2열 컴팩트 행(아이콘·이름·설명·액션). 내 항목(사용자 직접 추가: 커넥터 ADR-0022 / 스킬 ADR-0024) +
// 마켓플레이스(관리자 발행). 추가 폼·상세 시트·프레젠테이션 조각은 components/plugins/* 로 분리.

type Filter = 'all' | 'category' | 'skills';
type AddMode = null | 'connector' | 'skill';

export default function PluginsPage() {
  const [sections, setSections] = React.useState<MarketplaceSection[]>([]);
  const [connectors, setConnectors] = React.useState<Connector[]>([]);
  const [skills, setSkills] = React.useState<Skill[]>([]);
  const [filter, setFilter] = React.useState<Filter>('all');
  const [query, setQuery] = React.useState('');

  // 추가 폼(커넥터/스킬) + 파일 임포트
  const [addMode, setAddMode] = React.useState<AddMode>(null);
  const [editingSkill, setEditingSkill] = React.useState<Skill | null>(null);
  const [importing, setImporting] = React.useState(false);
  const importRef = React.useRef<HTMLInputElement>(null);

  // 삭제 확인 + 상세 시트
  const [delConn, setDelConn] = React.useState<Connector | null>(null);
  const [delSkill, setDelSkill] = React.useState<Skill | null>(null);
  const [shareSkill, setShareSkill] = React.useState<Skill | null>(null);
  const [sharedSkills, setSharedSkills] = React.useState<Skill[]>([]);
  const [detail, setDetail] = React.useState<Plugin | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    Promise.all([
      pluginsApi.marketplace(),
      connectorsApi.list(),
      skillsApi.list(),
      skillsApi.listShared().catch(() => [] as Skill[]),
    ])
      .then(([secs, conns, sks, sharedSks]) => {
        if (cancelled) return;
        setSections(secs);
        setConnectors(conns);
        setSkills(sks);
        setSharedSkills(sharedSks);
      })
      .catch(() => {
        if (!cancelled) toast.error('플러그인 정보를 불러오지 못했습니다.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  usePageHeader({ title: '플러그인' }, []);

  const categories = sections
    .map((s) => s.category)
    .filter((c): c is NonNullable<typeof c> => !!c);
  const allPlugins = sections.flatMap((s) => s.plugins);
  const catName = (id: string | null) =>
    categories.find((c) => c.id === id)?.name ?? '기타';
  const q = query.trim().toLowerCase();
  const match = (name: string, desc?: string | null) =>
    !q ||
    name.toLowerCase().includes(q) ||
    (desc ?? '').toLowerCase().includes(q);

  const mktPlugins = allPlugins.filter((p) => match(p.name, p.description));
  const myConnectors = connectors.filter((c) => match(c.name, c.description));
  const mySkills = skills.filter((s) => match(s.name, s.description));

  // ── 액션 ─────────────────────────────────────────────────────────────
  function openSkillForm(s: Skill | null) {
    setEditingSkill(s);
    setAddMode('skill');
  }
  function closeForm() {
    setAddMode(null);
    setEditingSkill(null);
  }
  function onSkillSaved(saved: Skill, isEdit: boolean) {
    setSkills((prev) =>
      isEdit
        ? prev.map((s) => (s.id === saved.id ? saved : s))
        : [saved, ...prev]
    );
  }
  // 상세 시트에서 연결/해제된 결과를 섹션·시트 상태에 반영.
  function patchInstalled(id: string, installed: boolean) {
    setSections((prev) =>
      prev.map((s) => ({
        ...s,
        plugins: s.plugins.map((p) => (p.id === id ? { ...p, installed } : p)),
      }))
    );
    setDetail((d) => (d && d.id === id ? { ...d, installed } : d));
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
      toast.error(
        '가져오기에 실패했습니다. (SKILL.md · .md · .txt · .zip만 지원)'
      );
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = '';
    }
  }

  // 스킬 행 액션(편집·삭제) — 내 항목·Skills 섹션 공용.
  const skillRow = (s: Skill) => (
    <Row
      key={s.id}
      icon={skillIconEl(s.icon, s.color)}
      color={s.color}
      name={s.name}
      desc={s.description || '지침 프리셋'}
      trailing={
        <>
          <Button
            size='sm'
            variant='ghost'
            onClick={() => openSkillForm(s)}
            aria-label='편집'
          >
            <Pencil className='size-4' />
          </Button>
          <Button
            size='sm'
            variant='ghost'
            onClick={() => setShareSkill(s)}
            aria-label='공유'
          >
            <Share2 className='size-4' />
          </Button>
          <Button
            size='sm'
            variant='ghost'
            onClick={() => setDelSkill(s)}
            aria-label='삭제'
          >
            <Trash2 className='size-4' />
          </Button>
        </>
      }
    />
  );

  // 공유됨 스킬 행 — 열람만(편집·삭제·재공유 불가).
  const sharedSkillRow = (s: Skill) => (
    <Row
      key={s.id}
      icon={skillIconEl(s.icon, s.color)}
      color={s.color}
      name={s.name}
      desc={s.description || '지침 프리셋'}
    />
  );

  // ── 렌더 ─────────────────────────────────────────────────────────────
  const showMine = filter === 'all';
  const showMarket = filter === 'all' || filter === 'category';
  const showSkills = filter === 'skills';

  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <input
        ref={importRef}
        type='file'
        multiple
        accept='.md,.txt,.zip,text/markdown,text/plain,application/zip'
        className='hidden'
        onChange={(e) => onImport(e.target.files)}
      />
      <div className='mx-auto max-w-4xl p-6'>
        {/* 검색 + 필터 칩 */}
        <div className='mb-5 flex flex-col gap-3 sm:flex-row sm:items-center'>
          <div className='relative flex-1'>
            <Search className='pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground' />
            <Input
              placeholder='플러그인·스킬 검색…'
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className='pl-9'
            />
          </div>
          <div className='flex gap-2'>
            <Chip active={filter === 'all'} onClick={() => setFilter('all')}>
              전체
            </Chip>
            <Chip
              active={filter === 'category'}
              onClick={() => setFilter('category')}
            >
              카테고리
            </Chip>
            <Chip
              active={filter === 'skills'}
              onClick={() => setFilter('skills')}
            >
              Skills
            </Chip>
          </div>
        </div>

        {/* 추가 폼 (커넥터/스킬) */}
        {addMode === 'connector' && (
          <AddConnectorForm
            onClose={closeForm}
            onCreated={(c) => setConnectors((prev) => [c, ...prev])}
          />
        )}
        {addMode === 'skill' && (
          <SkillForm
            editing={editingSkill}
            onClose={closeForm}
            onSaved={onSkillSaved}
          />
        )}

        {/* 내 항목 */}
        {showMine && (
          <Section
            title='내 항목'
            action={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size='sm' variant='outline' disabled={importing}>
                    <Plus /> 추가
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end'>
                  <DropdownMenuItem onClick={() => setAddMode('connector')}>
                    <Plug className='size-4' /> MCP 커넥터
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openSkillForm(null)}>
                    <Sparkles className='size-4' /> 스킬
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => importRef.current?.click()}>
                    <Upload className='size-4' /> 스킬 파일 가져오기
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          >
            {myConnectors.length + mySkills.length === 0 ? (
              <EmptyHint>
                직접 추가한 커넥터·스킬이 여기에 표시됩니다.
                &ldquo;추가&rdquo;로 시작하세요.
              </EmptyHint>
            ) : (
              <Grid>
                {myConnectors.map((c) => (
                  <Row
                    key={c.id}
                    icon={<Plug className='size-5' />}
                    color={c.enabled ? '#6366f1' : '#9ca3af'}
                    name={c.name}
                    desc={c.mcpUrl}
                    trailing={
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => setDelConn(c)}
                        aria-label='연결 해제'
                      >
                        <Wrench className='size-4' />
                      </Button>
                    }
                  />
                ))}
                {mySkills.map(skillRow)}
              </Grid>
            )}
          </Section>
        )}

        {/* 마켓플레이스 (전체: 평면 · 카테고리: 섹션별) */}
        {showMarket && filter === 'all' && (
          <Section
            title='마켓플레이스'
            action={
              categories.length > 0 ? (
                <button
                  onClick={() => setFilter('category')}
                  className='flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground'
                >
                  카테고리별 보기 <ChevronRight className='size-3.5' />
                </button>
              ) : undefined
            }
          >
            {mktPlugins.length === 0 ? (
              <EmptyHint>
                발행된 플러그인이 없습니다. 관리자가 발행하면 여기에 표시됩니다.
              </EmptyHint>
            ) : (
              <Grid>
                {mktPlugins.map((p) => (
                  <PluginRow
                    key={p.id}
                    p={p}
                    catName={catName(p.categoryId)}
                    onClick={() => setDetail(p)}
                  />
                ))}
              </Grid>
            )}
          </Section>
        )}
        {showMarket &&
          filter === 'category' &&
          sections.map((s) => {
            const plugins = s.plugins.filter((p) =>
              match(p.name, p.description)
            );
            if (plugins.length === 0) return null;
            return (
              <Section
                key={s.category?.id ?? 'uncat'}
                title={s.category?.name ?? '기타'}
              >
                <Grid>
                  {plugins.map((p) => (
                    <PluginRow
                      key={p.id}
                      p={p}
                      catName={catName(p.categoryId)}
                      onClick={() => setDetail(p)}
                    />
                  ))}
                </Grid>
              </Section>
            );
          })}

        {/* Skills 전용 */}
        {showSkills && (
          <Section
            title='Skills'
            action={
              <Button
                size='sm'
                variant='outline'
                onClick={() => openSkillForm(null)}
              >
                <Plus /> 스킬
              </Button>
            }
          >
            {mySkills.length === 0 ? (
              <EmptyHint>
                아직 스킬이 없습니다. &ldquo;스킬&rdquo;로 만들거나 파일을
                가져오세요.
              </EmptyHint>
            ) : (
              <Grid>{mySkills.map(skillRow)}</Grid>
            )}
          </Section>
        )}

        {/* 공유됨 (Shared with me) — 동료가 공유한 스킬(열람) */}
        {showSkills && sharedSkills.length > 0 && (
          <Section title='공유됨 (Shared with me)'>
            <Grid>{sharedSkills.map(sharedSkillRow)}</Grid>
          </Section>
        )}
      </div>

      {/* 상세 시트 */}
      <PluginDetailSheet
        plugin={detail}
        catName={catName}
        onClose={() => setDetail(null)}
        onInstalledChange={patchInstalled}
      />

      {/* 삭제 확인 */}
      <AlertDialog
        open={delConn !== null}
        onOpenChange={(o) => !o && setDelConn(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>연결을 해제할까요?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{delConn?.name}&rdquo; 커넥터 연결이 해제됩니다. 다시
              추가할 수 있습니다.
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
      <AlertDialog
        open={delSkill !== null}
        onOpenChange={(o) => !o && setDelSkill(null)}
      >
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

      {/* 스킬 공유 (ADR-0037 §C) — 팀 공용 지침. view 공유만. */}
      {shareSkill && (
        <ShareDialog
          open={shareSkill !== null}
          title={shareSkill.name}
          allowEdit={false}
          onClose={() => setShareSkill(null)}
          load={() => skillsApi.listShares(shareSkill.id)}
          save={(grants) =>
            skillsApi.setShares(shareSkill.id, grants).then(() => {})
          }
        />
      )}
    </div>
  );
}
