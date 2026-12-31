'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { organizationsApi, type Organization } from '@/api/organizations';
import { usersApi } from '@/api/users';
import { useTenantStore } from '@/stores/tenant-store';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { MasterDetail } from '@/components/layout/master-detail';
import type { User } from '@/features/users/data/schema';

// 조직관리 (ADR-0040) — 계층형(본부>부서>팀). 테넌트가 트리의 암묵 루트, 조직은 그 하위.
// 좌: 조직 트리(펼침/접힘). 우: 상세(이름·설명·상위조직·멤버 맵핑). 팝업 없음.
export function Organizations() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  // 새 조직 생성 시 미리 채울 상위 조직(트리에서 "하위 추가" 눌렀을 때).
  const [newParentId, setNewParentId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const tenantName = useTenantStore((s) => s.tenantName);

  const load = useCallback(async () => {
    try {
      const [os, us] = await Promise.all([
        organizationsApi.list(),
        usersApi.list().catch(() => []),
      ]);
      setOrgs(os);
      setUsers(us);
    } catch {
      toast.error('조직 데이터를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const tree = useMemo(() => buildTree(orgs), [orgs]);
  const current = selected && selected !== 'new' ? orgs.find((o) => o.id === selected) : null;

  // 검색어가 있으면 전체 펼침(매칭을 보이게). 트리 매칭은 이름 기준 평면 필터로 대체.
  const q = query.trim().toLowerCase();
  const filtered = q ? orgs.filter((o) => o.name.toLowerCase().includes(q)) : null;

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function startNew(parentId: string | null) {
    setNewParentId(parentId);
    setSelected('new');
  }

  return (
    <MasterDetail
      icon={Building2}
      title='조직관리'
      left={
        <>
          <div className='space-y-2 border-b p-2'>
            <Button
              size='sm'
              variant={selected === 'new' ? 'secondary' : 'outline'}
              className='w-full'
              onClick={() => startNew(null)}
            >
              <Plus className='size-4' /> 새 조직
            </Button>
            <div className='relative'>
              <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='조직 검색…'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <ScrollArea className='min-h-0 flex-1'>
            <div className='p-2'>
              {/* 테넌트 루트(읽기 전용) — 트리의 암묵 루트 */}
              <div className='mb-1 flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground'>
                <Building2 className='size-3.5' />
                <span className='truncate'>{tenantName ?? '우리 회사'}</span>
              </div>

              {filtered ? (
                // 검색 모드: 평면 매칭 목록
                <div className='space-y-0.5'>
                  {filtered.map((o) => (
                    <OrgRow
                      key={o.id}
                      org={o}
                      depth={0}
                      selected={selected === o.id}
                      onSelect={() => setSelected(o.id)}
                    />
                  ))}
                  {filtered.length === 0 && (
                    <p className='py-8 text-center text-xs text-muted-foreground'>
                      일치하는 조직이 없습니다.
                    </p>
                  )}
                </div>
              ) : (
                <TreeNodes
                  nodes={tree}
                  depth={0}
                  expanded={expanded}
                  selectedId={selected}
                  onToggle={toggleExpand}
                  onSelect={(id) => setSelected(id)}
                  onAddChild={(id) => startNew(id)}
                />
              )}
              {!filtered && tree.length === 0 && (
                <p className='py-8 text-center text-xs text-muted-foreground'>
                  조직이 없습니다. "새 조직"을 만드세요.
                </p>
              )}
            </div>
          </ScrollArea>
        </>
      }
      right={
        selected === null ? (
          <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
            왼쪽에서 조직을 선택하거나 "새 조직"을 만드세요.
          </div>
        ) : selected === 'new' ? (
          <NewOrgForm
            orgs={orgs}
            tenantName={tenantName}
            defaultParentId={newParentId}
            onSaved={async (id) => {
              await load();
              setSelected(id);
            }}
          />
        ) : current ? (
          <OrgDetail
            key={current.id}
            org={current}
            orgs={orgs}
            users={users}
            tenantName={tenantName}
            onChanged={load}
            onDeleted={async () => {
              await load();
              setSelected(null);
            }}
          />
        ) : null
      }
    />
  );
}

// ── 트리 구성 ──

type OrgNode = Organization & { children: OrgNode[] };

function buildTree(orgs: Organization[]): OrgNode[] {
  const byId = new Map<string, OrgNode>();
  for (const o of orgs) byId.set(o.id, { ...o, children: [] });
  const roots: OrgNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : null;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

// org의 모든 후손 id(자신 포함) — 상위 조직 선택지에서 제외(사이클 방지).
function descendantIds(orgs: Organization[], id: string): Set<string> {
  const children = new Map<string | null, string[]>();
  for (const o of orgs) {
    const key = o.parentId ?? null;
    children.set(key, [...(children.get(key) ?? []), o.id]);
  }
  const out = new Set<string>([id]);
  const stack = [...(children.get(id) ?? [])];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    stack.push(...(children.get(cur) ?? []));
  }
  return out;
}

function TreeNodes({
  nodes,
  depth,
  expanded,
  selectedId,
  onToggle,
  onSelect,
  onAddChild,
}: {
  nodes: OrgNode[];
  depth: number;
  expanded: Set<string>;
  selectedId: string | 'new' | null;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  onAddChild: (id: string) => void;
}) {
  return (
    <div className='space-y-0.5'>
      {nodes.map((n) => {
        const hasChildren = n.children.length > 0;
        const isOpen = expanded.has(n.id);
        return (
          <div key={n.id}>
            <OrgRow
              org={n}
              depth={depth}
              selected={selectedId === n.id}
              hasChildren={hasChildren}
              isOpen={isOpen}
              onToggle={() => onToggle(n.id)}
              onSelect={() => onSelect(n.id)}
              onAddChild={() => onAddChild(n.id)}
            />
            {hasChildren && isOpen && (
              <TreeNodes
                nodes={n.children}
                depth={depth + 1}
                expanded={expanded}
                selectedId={selectedId}
                onToggle={onToggle}
                onSelect={onSelect}
                onAddChild={onAddChild}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function OrgRow({
  org,
  depth,
  selected,
  hasChildren = false,
  isOpen = false,
  onToggle,
  onSelect,
  onAddChild,
}: {
  org: Organization;
  depth: number;
  selected: boolean;
  hasChildren?: boolean;
  isOpen?: boolean;
  onToggle?: () => void;
  onSelect: () => void;
  onAddChild?: () => void;
}) {
  return (
    <div
      className={`group flex items-center gap-1 rounded-md pr-1 transition ${
        selected ? 'bg-accent' : 'hover:bg-accent/50'
      }`}
      style={{ paddingLeft: `${depth * 14}px` }}
    >
      <button
        onClick={onToggle}
        className={`flex size-5 shrink-0 items-center justify-center rounded ${
          hasChildren ? 'text-muted-foreground hover:bg-accent' : 'invisible'
        }`}
        aria-label='펼치기'
      >
        {isOpen ? <ChevronDown className='size-3.5' /> : <ChevronRight className='size-3.5' />}
      </button>
      <button
        onClick={onSelect}
        className='flex min-w-0 flex-1 items-center gap-2 py-1.5 text-start'
      >
        <span className='truncate text-sm'>{org.name}</span>
        <Badge variant='outline' className='ms-auto shrink-0'>
          {org.memberCount}명
        </Badge>
      </button>
      {onAddChild && (
        <button
          onClick={onAddChild}
          className='shrink-0 rounded p-1 text-muted-foreground opacity-0 transition hover:bg-accent group-hover:opacity-100'
          aria-label='하위 조직 추가'
          title='하위 조직 추가'
        >
          <Plus className='size-3.5' />
        </button>
      )}
    </div>
  );
}

// ── 상세 ──

function OrgDetail({
  org,
  orgs,
  users,
  tenantName,
  onChanged,
  onDeleted,
}: {
  org: Organization;
  orgs: Organization[];
  users: User[];
  tenantName: string | null;
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [name, setName] = useState(org.name);
  const [description, setDescription] = useState(org.description ?? '');
  const [parentId, setParentId] = useState<string | null>(org.parentId ?? null);
  const [members, setMembers] = useState<Set<number>>(new Set());
  const [initialMembers, setInitialMembers] = useState<Set<number>>(new Set());
  const [memberQuery, setMemberQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const loadMembers = useCallback(async () => {
    try {
      const ids = await organizationsApi.getMembers(org.id);
      setMembers(new Set(ids));
      setInitialMembers(new Set(ids));
    } catch {
      /* 멤버 로드 실패는 무시 */
    }
  }, [org.id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadMembers();
  }, [loadMembers]);

  // 상위 조직 후보 — 자신·후손 제외(사이클 방지).
  const blocked = useMemo(() => descendantIds(orgs, org.id), [orgs, org.id]);
  const parentOptions = orgs.filter((o) => !blocked.has(o.id));

  const metaDirty =
    name !== org.name ||
    description !== (org.description ?? '') ||
    parentId !== (org.parentId ?? null);
  const membersDirty =
    members.size !== initialMembers.size || [...members].some((m) => !initialMembers.has(m));

  const filteredUsers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    return q
      ? users.filter(
          (u) => u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
        )
      : users;
  }, [users, memberQuery]);

  function toggleMember(id: number) {
    setMembers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    if (!name.trim()) {
      toast.error('이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      if (metaDirty) {
        await organizationsApi.update(org.id, {
          name: name.trim(),
          description: description.trim() || undefined,
          parentId,
        });
      }
      if (membersDirty) {
        await organizationsApi.setMembers(org.id, [...members]);
      }
      toast.success('저장했습니다.');
      await onChanged();
      setInitialMembers(new Set(members));
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (
      !window.confirm(
        `"${org.name}" 조직을 삭제할까요? 하위 조직·멤버십·관련 공유(grant)가 함께 삭제됩니다.`
      )
    )
      return;
    setSaving(true);
    try {
      await organizationsApi.remove(org.id);
      toast.success('삭제했습니다.');
      await onDeleted();
    } catch {
      toast.error('삭제 실패.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='flex h-full flex-col'>
      <div className='flex items-center gap-2 border-b p-3'>
        <Input
          className='max-w-xs'
          placeholder='조직 이름'
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Badge variant='outline' className='ms-auto'>
          멤버 {members.size}명
        </Badge>
        <Button size='sm' onClick={save} disabled={saving || (!metaDirty && !membersDirty)}>
          저장
        </Button>
      </div>

      <div className='grid gap-3 border-b p-3 sm:grid-cols-2'>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>상위 조직</label>
          <select
            className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
            value={parentId ?? ''}
            onChange={(e) => setParentId(e.target.value || null)}
          >
            <option value=''>{tenantName ?? '테넌트'} 직속 (최상위)</option>
            {parentOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>설명 (선택)</label>
          <Textarea
            rows={1}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
      </div>

      <div className='border-b p-3'>
        <div className='relative'>
          <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
          <Input
            className='pl-8'
            placeholder='멤버 추가·검색…'
            value={memberQuery}
            onChange={(e) => setMemberQuery(e.target.value)}
          />
        </div>
      </div>

      <ScrollArea className='min-h-0 flex-1'>
        <div className='space-y-0.5 p-3'>
          {filteredUsers.map((u) => {
            const id = Number(u.id);
            const on = members.has(id);
            return (
              <button
                key={String(u.id)}
                onClick={() => toggleMember(id)}
                className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-start text-sm transition ${
                  on ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent'
                }`}
              >
                <span className='truncate'>
                  {u.username}
                  <span className='ml-1 text-xs text-muted-foreground'>· {u.email}</span>
                </span>
                {on && <Check className='size-4 shrink-0 text-primary' />}
              </button>
            );
          })}
          {filteredUsers.length === 0 && (
            <p className='py-8 text-center text-xs text-muted-foreground'>사용자가 없습니다.</p>
          )}
        </div>
      </ScrollArea>

      <div className='border-t p-3'>
        <Button
          size='sm'
          variant='ghost'
          className='text-destructive'
          onClick={remove}
          disabled={saving}
        >
          <Trash2 className='size-4' /> 조직 삭제
        </Button>
      </div>
    </div>
  );
}

function NewOrgForm({
  orgs,
  tenantName,
  defaultParentId,
  onSaved,
}: {
  orgs: Organization[];
  tenantName: string | null;
  defaultParentId: string | null;
  onSaved: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState<string | null>(defaultParentId);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!name.trim()) {
      toast.error('이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const created = await organizationsApi.create({
        name: name.trim(),
        description: description.trim() || undefined,
        parentId,
      });
      toast.success('조직을 생성했습니다.');
      await onSaved(created.id);
    } catch {
      toast.error('생성에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea className='h-full'>
      <div className='max-w-md space-y-4 p-5'>
        <h2 className='text-sm font-semibold text-muted-foreground'>새 조직</h2>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>이름</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>상위 조직</label>
          <select
            className='w-full rounded-md border bg-background px-2 py-1.5 text-sm'
            value={parentId ?? ''}
            onChange={(e) => setParentId(e.target.value || null)}
          >
            <option value=''>{tenantName ?? '테넌트'} 직속 (최상위)</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>설명 (선택)</label>
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <p className='text-xs text-muted-foreground'>생성 후 상세에서 멤버를 추가하세요.</p>
        <div className='flex justify-end'>
          <Button size='sm' onClick={save} disabled={saving}>
            생성
          </Button>
        </div>
      </div>
    </ScrollArea>
  );
}
