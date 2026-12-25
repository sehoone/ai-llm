'use client';

import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { Puzzle, Plus, Trash2, Rocket, Pencil, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  pluginsApi,
  type Plugin,
  type PluginCategory,
  type PluginItemInput,
  type PluginItemType,
  type CreatePluginData,
} from '@/api/plugins';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'outline'> = {
  published: 'default',
  draft: 'secondary',
  deprecated: 'outline',
};

const ITEM_TYPES: PluginItemType[] = [
  'connector',
  'skill',
  'rag',
  'tool_policy',
];

const selectCls =
  'h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring';

// 플러그인 거버넌스 (ADR-0030) — 카탈로그 CRUD·발행·카테고리 관리·번들 구성. 저작은 admin.
export function Plugins() {
  const [tab, setTab] = useState<'plugins' | 'categories'>('plugins');
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [categories, setCategories] = useState<PluginCategory[]>([]);

  const load = useCallback(async () => {
    try {
      const [ps, cs] = await Promise.all([
        pluginsApi.list(),
        pluginsApi.listCategories(),
      ]);
      setPlugins(ps);
      setCategories(cs);
    } catch {
      toast.error('플러그인 데이터를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // 마운트 시 1회 로드 — 의도된 패턴(향후 react-query 전환 대상)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  return (
    <div className='mx-auto w-full max-w-4xl p-6'>
      <div className='mb-6 flex items-center gap-2'>
        <Puzzle className='size-5' />
        <h1 className='text-xl font-semibold'>플러그인</h1>
      </div>

      <div className='mb-6 flex gap-2'>
        <Button
          variant={tab === 'plugins' ? 'default' : 'outline'}
          size='sm'
          onClick={() => setTab('plugins')}
        >
          카탈로그
        </Button>
        <Button
          variant={tab === 'categories' ? 'default' : 'outline'}
          size='sm'
          onClick={() => setTab('categories')}
        >
          카테고리
        </Button>
      </div>

      {tab === 'plugins' ? (
        <PluginsTab
          plugins={plugins}
          categories={categories}
          reload={load}
          setPlugins={setPlugins}
        />
      ) : (
        <CategoriesTab categories={categories} reload={load} />
      )}
    </div>
  );
}

// ── 카탈로그 탭 ──────────────────────────────────────────────────────────────
function PluginsTab({
  plugins,
  categories,
  reload,
  setPlugins,
}: {
  plugins: Plugin[];
  categories: PluginCategory[];
  reload: () => Promise<void>;
  setPlugins: Dispatch<SetStateAction<Plugin[]>>;
}) {
  const [creating, setCreating] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const catName = (id: string | null) =>
    categories.find((c) => c.id === id)?.name ?? '미분류';

  async function publish(p: Plugin) {
    try {
      const updated = await pluginsApi.publish(p.id);
      setPlugins((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      toast.success(`"${p.name}"을(를) 발행했습니다.`);
    } catch {
      toast.error('발행에 실패했습니다.');
    }
  }

  async function remove(p: Plugin) {
    if (
      !window.confirm(
        `"${p.name}" 플러그인을 삭제할까요? 설치·번들 구성도 함께 제거됩니다.`
      )
    )
      return;
    try {
      await pluginsApi.remove(p.id);
      setPlugins((prev) => prev.filter((x) => x.id !== p.id));
    } catch {
      toast.error('삭제에 실패했습니다.');
    }
  }

  return (
    <div className='space-y-3'>
      <div className='flex justify-end'>
        <Button size='sm' onClick={() => setCreating((v) => !v)}>
          <Plus /> 새 플러그인
        </Button>
      </div>

      {creating && (
        <PluginForm
          categories={categories}
          onCancel={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false);
            await reload();
          }}
        />
      )}

      {plugins.map((p) =>
        editId === p.id ? (
          <PluginForm
            key={p.id}
            plugin={p}
            categories={categories}
            onCancel={() => setEditId(null)}
            onSaved={async () => {
              setEditId(null);
              await reload();
            }}
          />
        ) : (
          <div key={p.id} className='rounded-xl border bg-card p-4'>
            <div className='flex items-start gap-3'>
              <Puzzle className='size-5 shrink-0' style={{ color: p.color }} />
              <div className='min-w-0 flex-1'>
                <div className='flex items-center gap-2'>
                  <span className='truncate font-medium'>{p.name}</span>
                  <Badge variant={STATUS_VARIANT[p.status] ?? 'secondary'}>
                    {p.status}
                  </Badge>
                  <span className='text-xs text-muted-foreground'>
                    v{p.version}
                  </span>
                </div>
                <div className='truncate text-xs text-muted-foreground'>
                  {catName(p.categoryId)} · 번들 {p.items.length}개 ·{' '}
                  {p.visibility}
                </div>
              </div>
              {p.status !== 'published' && (
                <Button size='sm' variant='outline' onClick={() => publish(p)}>
                  <Rocket className='size-4' /> 발행
                </Button>
              )}
              <Button
                size='sm'
                variant='ghost'
                onClick={() => setEditId(p.id)}
                aria-label='편집'
              >
                <Pencil className='size-4' />
              </Button>
              <button
                onClick={() => remove(p)}
                className='text-muted-foreground transition hover:text-destructive'
                aria-label='삭제'
              >
                <Trash2 className='size-4' />
              </button>
            </div>
          </div>
        )
      )}

      {plugins.length === 0 && !creating && (
        <p className='py-16 text-center text-sm text-muted-foreground'>
          아직 플러그인이 없습니다. &ldquo;새 플러그인&rdquo;으로 카탈로그에
          추가하세요.
        </p>
      )}
    </div>
  );
}

// ── 플러그인 생성/편집 폼 (메타 + 번들 구성) ──────────────────────────────────
function PluginForm({
  plugin,
  categories,
  onCancel,
  onSaved,
}: {
  plugin?: Plugin;
  categories: PluginCategory[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(plugin?.name ?? '');
  const [description, setDescription] = useState(plugin?.description ?? '');
  const [categoryId, setCategoryId] = useState(plugin?.categoryId ?? '');
  const [icon, setIcon] = useState(plugin?.icon ?? 'puzzle');
  const [color, setColor] = useState(plugin?.color ?? '#6366f1');
  const [version, setVersion] = useState(plugin?.version ?? '0.1.0');
  const [visibility, setVisibility] = useState(plugin?.visibility ?? 'all');
  const [items, setItems] = useState<PluginItemInput[]>(
    (plugin?.items ?? []).map((it) => ({
      itemType: it.itemType,
      refId: it.refId ?? '',
      config: it.config,
      sort: it.sort,
    }))
  );
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!name.trim()) {
      toast.error('이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const payload: CreatePluginData = {
        name: name.trim(),
        description: description.trim() || undefined,
        categoryId: categoryId || null,
        icon: icon.trim() || 'puzzle',
        color: color.trim() || '#6366f1',
        version: version.trim() || '0.1.0',
        visibility: visibility.trim() || 'all',
      };
      const saved = plugin
        ? await pluginsApi.update(plugin.id, payload)
        : await pluginsApi.create(payload);
      // 번들 구성은 PUT /items로 전량 교체. refId 빈 행(tool_policy 제외)은 제외.
      const cleaned = items
        .filter(
          (it) => it.itemType === 'tool_policy' || (it.refId ?? '').trim()
        )
        .map((it, i) => ({
          itemType: it.itemType,
          refId: (it.refId ?? '').trim() || null,
          config: it.config ?? {},
          sort: i,
        }));
      await pluginsApi.setItems(saved.id, cleaned);
      toast.success(plugin ? '수정했습니다.' : '플러그인을 생성했습니다.');
      await onSaved();
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  function updateItem(idx: number, next: Partial<PluginItemInput>) {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, ...next } : it))
    );
  }

  return (
    <div className='space-y-3 rounded-xl border bg-card p-4'>
      <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
        <Input
          placeholder='이름'
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          className={selectCls}
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          <option value=''>카테고리 없음</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <Textarea
        placeholder='설명 (선택)'
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
      />
      <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
        <Input
          placeholder='icon'
          value={icon}
          onChange={(e) => setIcon(e.target.value)}
        />
        <Input
          placeholder='#color'
          value={color}
          onChange={(e) => setColor(e.target.value)}
        />
        <Input
          placeholder='version'
          value={version}
          onChange={(e) => setVersion(e.target.value)}
        />
        <Input
          placeholder='visibility (all | role:MANAGER)'
          value={visibility}
          onChange={(e) => setVisibility(e.target.value)}
        />
      </div>

      {/* 번들 구성 — 기존 원시(connector/skill/rag) 참조 id 또는 tool_policy 설정 */}
      <div className='space-y-2 rounded-lg border border-dashed p-3'>
        <div className='flex items-center justify-between'>
          <span className='text-sm font-medium'>번들 구성</span>
          <Button
            size='sm'
            variant='outline'
            onClick={() =>
              setItems((prev) => [
                ...prev,
                {
                  itemType: 'connector',
                  refId: '',
                  config: {},
                  sort: prev.length,
                },
              ])
            }
          >
            <Plus className='size-3.5' /> 항목 추가
          </Button>
        </div>
        {items.length === 0 && (
          <p className='text-xs text-muted-foreground'>
            커넥터·스킬·지식(rag) id를 참조하거나 tool_policy로 도구 위험 티어를
            조정합니다.
          </p>
        )}
        {items.map((it, idx) => (
          <div key={idx} className='flex items-center gap-2'>
            <select
              className={selectCls}
              value={it.itemType}
              onChange={(e) =>
                updateItem(idx, { itemType: e.target.value as PluginItemType })
              }
            >
              {ITEM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {it.itemType === 'tool_policy' ? (
              <Input
                className='flex-1 font-mono text-xs'
                placeholder='{"tool":"jira.create","tier":"AUTO"}'
                value={JSON.stringify(it.config ?? {})}
                onChange={(e) => {
                  try {
                    updateItem(idx, {
                      config: JSON.parse(e.target.value || '{}'),
                    });
                  } catch {
                    /* 유효한 JSON이 될 때까지 무시 */
                  }
                }}
              />
            ) : (
              <Input
                className='flex-1'
                placeholder={`${it.itemType} id`}
                value={it.refId ?? ''}
                onChange={(e) => updateItem(idx, { refId: e.target.value })}
              />
            )}
            <button
              onClick={() =>
                setItems((prev) => prev.filter((_, i) => i !== idx))
              }
              className='text-muted-foreground hover:text-destructive'
              aria-label='항목 제거'
            >
              <X className='size-4' />
            </button>
          </div>
        ))}
      </div>

      <div className='flex justify-end gap-2'>
        <Button variant='outline' onClick={onCancel} disabled={saving}>
          취소
        </Button>
        <Button onClick={save} disabled={saving}>
          {plugin ? '저장' : '생성'}
        </Button>
      </div>
    </div>
  );
}

// ── 카테고리 탭 ──────────────────────────────────────────────────────────────
function CategoriesTab({
  categories,
  reload,
}: {
  categories: PluginCategory[];
  reload: () => Promise<void>;
}) {
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [sort, setSort] = useState('0');
  const [saving, setSaving] = useState(false);

  async function create() {
    if (!slug.trim() || !name.trim()) {
      toast.error('slug와 이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      await pluginsApi.createCategory({
        slug: slug.trim(),
        name: name.trim(),
        sortOrder: Number(sort) || 0,
      });
      setSlug('');
      setName('');
      setSort('0');
      await reload();
      toast.success('카테고리를 추가했습니다.');
    } catch {
      toast.error('추가에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(c: PluginCategory) {
    if (
      !window.confirm(
        `"${c.name}" 카테고리를 삭제할까요? 소속 플러그인은 미분류로 이동합니다.`
      )
    )
      return;
    try {
      await pluginsApi.deleteCategory(c.id);
      await reload();
    } catch {
      toast.error('삭제에 실패했습니다.');
    }
  }

  return (
    <div className='space-y-3'>
      <div className='grid grid-cols-1 gap-2 rounded-xl border bg-card p-4 sm:grid-cols-[1fr_1fr_80px_auto]'>
        <Input
          placeholder='slug (예: productivity)'
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
        />
        <Input
          placeholder='이름 (예: 생산성)'
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Input
          placeholder='정렬'
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        />
        <Button onClick={create} disabled={saving}>
          <Plus /> 추가
        </Button>
      </div>

      {categories.map((c) => (
        <div
          key={c.id}
          className='flex items-center gap-3 rounded-xl border bg-card p-4'
        >
          <div className='min-w-0 flex-1'>
            <div className='truncate font-medium'>{c.name}</div>
            <div className='truncate text-xs text-muted-foreground'>
              {c.slug} · 정렬 {c.sortOrder}
            </div>
          </div>
          <button
            onClick={() => remove(c)}
            className='text-muted-foreground transition hover:text-destructive'
            aria-label='삭제'
          >
            <Trash2 className='size-4' />
          </button>
        </div>
      ))}

      {categories.length === 0 && (
        <p className='py-16 text-center text-sm text-muted-foreground'>
          카테고리가 없습니다. 마켓플레이스는 카테고리별로 섹션 그룹핑됩니다.
        </p>
      )}
    </div>
  );
}
