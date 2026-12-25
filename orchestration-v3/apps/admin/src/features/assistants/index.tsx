'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bot, Plus, Trash2, Rocket, Pencil, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  assistantsApi,
  type Assistant,
  type AssistantItemInput,
  type CreateAssistantData,
  type GrantInput,
} from '@/api/assistants';
import { groupsApi, type Group } from '@/api/groups';
import { llmResourceApi, type ChatModel } from '@/api/llm-resources';
import { pluginsApi, type PluginCategory } from '@/api/plugins';
import { ragApi, type RagGroup } from '@/api/rag';
import { usersApi } from '@/api/users';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { User } from '@/features/users/data/schema';

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'outline'> = {
  published: 'default',
  draft: 'secondary',
  deprecated: 'outline',
};

type AssistantItemType = 'connector' | 'skill' | 'tool_policy' | 'builtin_tool';
const ITEM_TYPES: AssistantItemType[] = [
  'connector',
  'skill',
  'tool_policy',
  'builtin_tool',
];
// Responses 호스티드 내장도구 (ADR-0036). azure 모델에서만 실제 활성.
const BUILTIN_TOOLS = ['code_interpreter'];
type SubjectType = 'all' | 'role' | 'user' | 'group';
const SUBJECT_TYPES: SubjectType[] = ['all', 'role', 'user', 'group'];
const ROLES = ['SYSADMIN', 'MANAGER', 'USER'];

const selectCls =
  'h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring';

// 어시스턴트 거버넌스 (ADR-0033) — admin 저작 독립 챗 서비스(한정 이용).
// 프롬프트·모델·도구·지식을 관리자가 정의하고, 가시성은 grant(ADR-0034)로 제어한다.
export function Assistants() {
  const [assistants, setAssistants] = useState<Assistant[]>([]);
  const [categories, setCategories] = useState<PluginCategory[]>([]);
  const [models, setModels] = useState<ChatModel[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [ragGroups, setRagGroups] = useState<RagGroup[]>([]);

  const load = useCallback(async () => {
    try {
      const [as, cs, ms, gs, us, rgs] = await Promise.all([
        assistantsApi.list(),
        pluginsApi.listCategories().catch(() => []),
        llmResourceApi.chatModels().catch(() => []),
        groupsApi.list().catch(() => []),
        usersApi.list().catch(() => []),
        ragApi.listGroups().catch(() => []),
      ]);
      setAssistants(as);
      setCategories(cs);
      setModels(ms);
      setGroups(gs);
      setUsers(us);
      setRagGroups(rgs);
    } catch {
      toast.error('어시스턴트 데이터를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // 마운트 시 1회 로드 — 의도된 패턴(향후 react-query 전환 대상)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const [creating, setCreating] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const catName = (id: string | null) =>
    categories.find((c) => c.id === id)?.name ?? '미분류';
  const modelName = (id: number | null) =>
    id == null
      ? '기본 모델'
      : (models.find((m) => m.id === id)?.name ?? `#${id}`);

  async function publish(a: Assistant) {
    try {
      const updated = await assistantsApi.publish(a.id);
      setAssistants((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      toast.success(`"${a.name}"을(를) 발행했습니다.`);
    } catch {
      toast.error('발행에 실패했습니다.');
    }
  }

  async function remove(a: Assistant) {
    if (
      !window.confirm(
        `"${a.name}" 어시스턴트를 삭제할까요? 번들·가시성 설정도 함께 제거됩니다.`
      )
    )
      return;
    try {
      await assistantsApi.remove(a.id);
      setAssistants((prev) => prev.filter((x) => x.id !== a.id));
    } catch {
      toast.error('삭제에 실패했습니다.');
    }
  }

  return (
    <div className='mx-auto w-full max-w-4xl p-6'>
      <div className='mb-6 flex items-center gap-2'>
        <Bot className='size-5' />
        <h1 className='text-xl font-semibold'>어시스턴트</h1>
      </div>

      <AccessPolicyPanel />

      <div className='space-y-3'>
        <div className='flex justify-end'>
          <Button size='sm' onClick={() => setCreating((v) => !v)}>
            <Plus /> 새 어시스턴트
          </Button>
        </div>

        {creating && (
          <AssistantForm
            categories={categories}
            models={models}
            groups={groups}
            users={users}
            ragGroups={ragGroups}
            onCancel={() => setCreating(false)}
            onSaved={async () => {
              setCreating(false);
              await load();
            }}
          />
        )}

        {assistants.map((a) =>
          editId === a.id ? (
            <AssistantForm
              key={a.id}
              assistant={a}
              categories={categories}
              models={models}
              groups={groups}
              users={users}
              ragGroups={ragGroups}
              onCancel={() => setEditId(null)}
              onSaved={async () => {
                setEditId(null);
                await load();
              }}
            />
          ) : (
            <div key={a.id} className='rounded-xl border bg-card p-4'>
              <div className='flex items-start gap-3'>
                <Bot className='size-5 shrink-0' style={{ color: a.color }} />
                <div className='min-w-0 flex-1'>
                  <div className='flex items-center gap-2'>
                    <span className='truncate font-medium'>{a.name}</span>
                    <Badge variant={STATUS_VARIANT[a.status] ?? 'secondary'}>
                      {a.status}
                    </Badge>
                  </div>
                  <div className='truncate text-xs text-muted-foreground'>
                    {catName(a.categoryId)} · {modelName(a.llmResourceId)} ·
                    번들 {a.items?.length ?? 0}개
                  </div>
                </div>
                {a.status !== 'published' && (
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => publish(a)}
                  >
                    <Rocket className='size-4' /> 발행
                  </Button>
                )}
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() => setEditId(a.id)}
                  aria-label='편집'
                >
                  <Pencil className='size-4' />
                </Button>
                <button
                  onClick={() => remove(a)}
                  className='text-muted-foreground transition hover:text-destructive'
                  aria-label='삭제'
                >
                  <Trash2 className='size-4' />
                </button>
              </div>
            </div>
          )
        )}

        {assistants.length === 0 && !creating && (
          <p className='py-16 text-center text-sm text-muted-foreground'>
            아직 어시스턴트가 없습니다. &ldquo;새 어시스턴트&rdquo;로
            추가하세요. 발행 + 가시성 grant를 설정해야 포털 &ldquo;일반
            대화&rdquo;에 노출됩니다.
          </p>
        )}
      </div>
    </div>
  );
}

// ── 전체접근 정책 (역할 wildcard grant — ADR-0035 §4) ────────────────────────
// SYSADMIN은 암묵적 전체접근(저작자). MANAGER·USER는 토글 시 "전체 어시스턴트 접근" 부여.
const POLICY_ROLES = ['MANAGER', 'USER'] as const;

function AccessPolicyPanel() {
  const [enabled, setEnabled] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    assistantsApi
      .getAccessPolicy()
      .then((grants) =>
        setEnabled(
          new Set(
            grants
              .filter((g) => g.subjectType === 'role' && g.subjectId)
              .map((g) => g.subjectId as string)
          )
        )
      )
      .catch(() => {});
  }, []);

  async function toggle(role: string) {
    const next = new Set(enabled);
    if (next.has(role)) next.delete(role);
    else next.add(role);
    setEnabled(next);
    setSaving(true);
    try {
      await assistantsApi.setAccessPolicy(
        Array.from(next).map((r) => ({ subjectType: 'role', subjectId: r }))
      );
      toast.success('접근 정책을 저장했습니다.');
    } catch {
      toast.error('저장에 실패했습니다.');
      setEnabled(enabled); // 롤백
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='mb-6 space-y-2 rounded-xl border bg-card p-4'>
      <div className='text-sm font-medium'>전체 어시스턴트 접근 정책</div>
      <p className='text-xs text-muted-foreground'>
        켠 역할은 발행된 <b>모든</b> 어시스턴트에 접근합니다(개별 grant 불필요).
        SYSADMIN은 항상 전체 접근.
      </p>
      <div className='flex flex-wrap gap-2 pt-1'>
        <Badge variant='default'>SYSADMIN · 전체 (고정)</Badge>
        {POLICY_ROLES.map((r) => (
          <button
            key={r}
            disabled={saving}
            onClick={() => toggle(r)}
            className={`rounded-md border px-3 py-1 text-xs transition ${
              enabled.has(r)
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border text-muted-foreground hover:bg-accent'
            }`}
          >
            {r} · {enabled.has(r) ? '전체 접근 ✓' : 'grant된 것만'}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── 생성/편집 폼 (메타 + 프롬프트 + 모델 + 번들 + 가시성 grant) ──────────────────
function AssistantForm({
  assistant,
  categories,
  models,
  groups,
  users,
  ragGroups,
  onCancel,
  onSaved,
}: {
  assistant?: Assistant;
  categories: PluginCategory[];
  models: ChatModel[];
  groups: Group[];
  users: User[];
  ragGroups: RagGroup[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(assistant?.name ?? '');
  const [description, setDescription] = useState(assistant?.description ?? '');
  const [categoryId, setCategoryId] = useState(assistant?.categoryId ?? '');
  const [icon, setIcon] = useState(assistant?.icon ?? 'bot');
  const [color, setColor] = useState(assistant?.color ?? '#6366f1');
  const [instructions, setInstructions] = useState(
    assistant?.instructions ?? ''
  );
  const [llmResourceId, setLlmResourceId] = useState<string>(
    assistant?.llmResourceId != null ? String(assistant.llmResourceId) : ''
  );
  const [ragGroup, setRagGroup] = useState(assistant?.ragGroup ?? '');
  const [items, setItems] = useState<AssistantItemInput[]>(
    (assistant?.items ?? []).map((it) => ({
      itemType: it.itemType as AssistantItemType,
      refId: it.refId ?? '',
      config: it.config,
      sort: it.sort,
    }))
  );
  const [grants, setGrants] = useState<GrantInput[]>([]);
  const [saving, setSaving] = useState(false);

  // 편집 시 기존 grant 로드.
  useEffect(() => {
    if (!assistant) return;
    assistantsApi
      .listGrants(assistant.id)
      .then((rows) =>
        setGrants(
          rows.map((g) => ({
            subjectType: g.subjectType,
            subjectId: g.subjectId,
          }))
        )
      )
      .catch(() => {
        /* grant 로드 실패는 무시 */
      });
  }, [assistant]);

  async function save() {
    if (!name.trim()) {
      toast.error('이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const payload: CreateAssistantData = {
        name: name.trim(),
        description: description.trim() || undefined,
        categoryId: categoryId || null,
        icon: icon.trim() || 'bot',
        color: color.trim() || '#6366f1',
        instructions,
        llmResourceId: llmResourceId ? Number(llmResourceId) : null,
        ragGroup: ragGroup.trim() || null,
        sortOrder: assistant?.sortOrder ?? 0,
      };
      const saved = assistant
        ? await assistantsApi.update(assistant.id, payload)
        : await assistantsApi.create(payload);
      // 번들·grant는 전량 교체. refId 빈 행 제외(tool_policy·builtin_tool은 refId 없음).
      const cleanedItems = items
        .filter(
          (it) =>
            it.itemType === 'tool_policy' ||
            it.itemType === 'builtin_tool' ||
            (it.refId ?? '').trim()
        )
        .map((it, i) => ({
          itemType: it.itemType,
          refId: (it.refId ?? '').trim() || null,
          config: it.config ?? {},
          sort: i,
        }));
      await assistantsApi.setItems(saved.id, cleanedItems);
      const cleanedGrants = grants
        .filter((g) => g.subjectType === 'all' || (g.subjectId ?? '').trim())
        .map((g) => ({
          subjectType: g.subjectType,
          subjectId:
            g.subjectType === 'all' ? null : (g.subjectId ?? '').trim() || null,
        }));
      await assistantsApi.setGrants(saved.id, cleanedGrants);
      toast.success(assistant ? '수정했습니다.' : '어시스턴트를 생성했습니다.');
      await onSaved();
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  function updateItem(idx: number, next: Partial<AssistantItemInput>) {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, ...next } : it))
    );
  }
  function updateGrant(idx: number, next: Partial<GrantInput>) {
    setGrants((prev) =>
      prev.map((g, i) => (i === idx ? { ...g, ...next } : g))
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
        placeholder='설명 (선택 — 카탈로그 카드에 노출)'
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
      />

      {/* 시스템 프롬프트 — 한정 이용의 핵심 */}
      <div className='space-y-1'>
        <label className='text-sm font-medium'>시스템 프롬프트</label>
        <Textarea
          placeholder='이 어시스턴트의 역할·지침을 적습니다. 대화에 강제 적용됩니다.'
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={6}
        />
      </div>

      <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>모델 (강제)</label>
          <select
            className={`${selectCls} w-full`}
            value={llmResourceId}
            onChange={(e) => setLlmResourceId(e.target.value)}
          >
            <option value=''>기본 모델</option>
            {models.map((m) => (
              <option key={m.id} value={String(m.id)}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>
            지식 (RAG 그룹, 선택)
          </label>
          <select
            className={`${selectCls} w-full`}
            value={ragGroup}
            onChange={(e) => setRagGroup(e.target.value)}
          >
            <option value=''>지식 없음</option>
            {ragGroups.map((g) => (
              <option key={g.id} value={g.name}>
                {g.name} · 문서 {g.docCount}
              </option>
            ))}
            {/* 레거시/외부 값 보존 — 목록에 없는 기존 rag_group이면 그대로 한 항목 노출 */}
            {ragGroup && !ragGroups.some((g) => g.name === ragGroup) && (
              <option value={ragGroup}>{ragGroup} (기존)</option>
            )}
          </select>
        </div>
      </div>

      <div className='grid grid-cols-2 gap-3'>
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
      </div>

      {/* 번들 구성 — connector/skill id 참조 또는 tool_policy 설정 (어시스턴트 도구로 치환) */}
      <div className='space-y-2 rounded-lg border border-dashed p-3'>
        <div className='flex items-center justify-between'>
          <span className='text-sm font-medium'>도구 구성</span>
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
            커넥터·스킬 id를 참조하거나 tool_policy로 도구 위험 티어를
            조정합니다. 비우면 기본 도구만.
          </p>
        )}
        {items.map((it, idx) => (
          <div key={idx} className='flex items-center gap-2'>
            <select
              className={selectCls}
              value={it.itemType}
              onChange={(e) => {
                const next = e.target.value as AssistantItemType;
                // builtin_tool로 전환 시 config.tool을 기본 주입(저장 시 빈 config로 누락되지 않게).
                updateItem(idx, {
                  itemType: next,
                  config:
                    next === 'builtin_tool'
                      ? { tool: BUILTIN_TOOLS[0] }
                      : it.config,
                });
              }}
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
            ) : it.itemType === 'builtin_tool' ? (
              <select
                className={`${selectCls} flex-1`}
                value={(it.config?.tool as string) ?? BUILTIN_TOOLS[0]}
                onChange={(e) =>
                  updateItem(idx, { config: { tool: e.target.value } })
                }
              >
                {BUILTIN_TOOLS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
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

      {/* 가시성 grant — 전원/역할/사용자/그룹. 비우면 아무에게도 안 보인다. */}
      <div className='space-y-2 rounded-lg border border-dashed p-3'>
        <div className='flex items-center justify-between'>
          <span className='text-sm font-medium'>가시성</span>
          <Button
            size='sm'
            variant='outline'
            onClick={() =>
              setGrants((prev) => [
                ...prev,
                { subjectType: 'all', subjectId: null },
              ])
            }
          >
            <Plus className='size-3.5' /> grant 추가
          </Button>
        </div>
        {grants.length === 0 && (
          <p className='text-xs text-muted-foreground'>
            grant가 없으면 포털에서 아무에게도 보이지 않습니다. 전원 공개는
            &ldquo;all&rdquo;.
          </p>
        )}
        {grants.map((g, idx) => (
          <div key={idx} className='flex items-center gap-2'>
            <select
              className={selectCls}
              value={g.subjectType}
              onChange={(e) =>
                updateGrant(idx, {
                  subjectType: e.target.value as SubjectType,
                  subjectId: null,
                })
              }
            >
              {SUBJECT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {g.subjectType === 'role' && (
              <select
                className={`${selectCls} flex-1`}
                value={g.subjectId ?? ''}
                onChange={(e) =>
                  updateGrant(idx, { subjectId: e.target.value })
                }
              >
                <option value=''>역할 선택</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            )}
            {g.subjectType === 'group' && (
              <select
                className={`${selectCls} flex-1`}
                value={g.subjectId ?? ''}
                onChange={(e) =>
                  updateGrant(idx, { subjectId: e.target.value })
                }
              >
                <option value=''>그룹 선택</option>
                {groups.map((gr) => (
                  <option key={gr.id} value={gr.id}>
                    {gr.name}
                  </option>
                ))}
              </select>
            )}
            {g.subjectType === 'user' && (
              <select
                className={`${selectCls} flex-1`}
                value={g.subjectId ?? ''}
                onChange={(e) =>
                  updateGrant(idx, { subjectId: e.target.value })
                }
              >
                <option value=''>사용자 선택</option>
                {users.map((u) => (
                  <option key={String(u.id)} value={String(u.id)}>
                    {u.username ?? u.email ?? u.id}
                  </option>
                ))}
              </select>
            )}
            {g.subjectType === 'all' && (
              <span className='flex-1 text-xs text-muted-foreground'>
                전원 공개
              </span>
            )}
            <button
              onClick={() =>
                setGrants((prev) => prev.filter((_, i) => i !== idx))
              }
              className='text-muted-foreground hover:text-destructive'
              aria-label='grant 제거'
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
          {assistant ? '저장' : '생성'}
        </Button>
      </div>
    </div>
  );
}
