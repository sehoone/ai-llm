'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Plus, Search, Trash2, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { groupsApi, type Group } from '@/api/groups';
import { usersApi } from '@/api/users';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import type { User } from '@/features/users/data/schema';

// 사용자 그룹 (ADR-0034) — 좌우 분할(마스터-디테일), 팝업 없음.
// 부서·팀 묶음. 어시스턴트 등 리소스 가시성 grant의 subject로 쓰인다.
export function Groups() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const [gs, us] = await Promise.all([groupsApi.list(), usersApi.list().catch(() => [])]);
      setGroups(gs);
      setUsers(us);
    } catch {
      toast.error('그룹 데이터를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? groups.filter((g) => g.name.toLowerCase().includes(q)) : groups;
  }, [groups, query]);

  const current = selected && selected !== 'new' ? groups.find((g) => g.id === selected) : null;

  return (
    <div className='p-6'>
      <div className='mb-4 flex items-center gap-2'>
        <UsersRound className='size-5' />
        <h1 className='text-xl font-semibold'>사용자 그룹</h1>
      </div>

      <div className='flex h-[calc(100svh-11rem)] overflow-hidden rounded-xl border bg-card'>
        <div className='flex w-72 shrink-0 flex-col border-r'>
          <div className='space-y-2 border-b p-2'>
            <Button
              size='sm'
              variant={selected === 'new' ? 'secondary' : 'outline'}
              className='w-full'
              onClick={() => setSelected('new')}
            >
              <Plus className='size-4' /> 새 그룹
            </Button>
            <div className='relative'>
              <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
              <Input
                className='pl-8'
                placeholder='그룹 검색…'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <ScrollArea className='min-h-0 flex-1'>
            <div className='p-2'>
              {filtered.map((g) => (
                <button
                  key={g.id}
                  onClick={() => setSelected(g.id)}
                  className={`mb-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-start transition ${
                    selected === g.id ? 'bg-accent' : 'hover:bg-accent/50'
                  }`}
                >
                  <div className='min-w-0 flex-1'>
                    <div className='truncate text-sm font-medium'>{g.name}</div>
                    {g.description && (
                      <div className='truncate text-xs text-muted-foreground'>{g.description}</div>
                    )}
                  </div>
                  <Badge variant='outline' className='shrink-0'>
                    {g.memberCount}명
                  </Badge>
                </button>
              ))}
              {filtered.length === 0 && (
                <p className='py-8 text-center text-xs text-muted-foreground'>그룹이 없습니다.</p>
              )}
            </div>
          </ScrollArea>
        </div>

        <div className='min-w-0 flex-1'>
          {selected === null ? (
            <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
              왼쪽에서 그룹을 선택하거나 "새 그룹"을 만드세요.
            </div>
          ) : selected === 'new' ? (
            <NewGroupForm
              onSaved={async (id) => {
                await load();
                setSelected(id);
              }}
            />
          ) : current ? (
            <GroupDetail
              key={current.id}
              group={current}
              users={users}
              onChanged={load}
              onDeleted={async () => {
                await load();
                setSelected(null);
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function GroupDetail({
  group,
  users,
  onChanged,
  onDeleted,
}: {
  group: Group;
  users: User[];
  onChanged: () => Promise<void>;
  onDeleted: () => Promise<void>;
}) {
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? '');
  const [members, setMembers] = useState<Set<number>>(new Set());
  const [initialMembers, setInitialMembers] = useState<Set<number>>(new Set());
  const [memberQuery, setMemberQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const loadMembers = useCallback(async () => {
    try {
      const ids = await groupsApi.getMembers(group.id);
      setMembers(new Set(ids));
      setInitialMembers(new Set(ids));
    } catch {
      /* 멤버 로드 실패는 무시 */
    }
  }, [group.id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadMembers();
  }, [loadMembers]);

  const metaDirty = name !== group.name || description !== (group.description ?? '');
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
        await groupsApi.update(group.id, {
          name: name.trim(),
          description: description.trim() || undefined,
        });
      }
      if (membersDirty) {
        await groupsApi.setMembers(group.id, [...members]);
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
    if (!window.confirm(`"${group.name}" 그룹을 삭제할까요? 멤버십·관련 가시성 grant도 정리됩니다.`))
      return;
    setSaving(true);
    try {
      await groupsApi.remove(group.id);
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
          placeholder='그룹 이름'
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

      <div className='border-b p-3'>
        <Textarea
          placeholder='설명 (선택)'
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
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
          <Trash2 className='size-4' /> 그룹 삭제
        </Button>
      </div>
    </div>
  );
}

function NewGroupForm({ onSaved }: { onSaved: (id: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!name.trim()) {
      toast.error('이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const created = await groupsApi.create({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      toast.success('그룹을 생성했습니다.');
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
        <h2 className='text-sm font-semibold text-muted-foreground'>새 그룹</h2>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>이름</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <label className='text-xs text-muted-foreground'>설명 (선택)</label>
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <p className='text-xs text-muted-foreground'>
          생성 후 상세에서 멤버를 추가하세요.
        </p>
        <div className='flex justify-end'>
          <Button size='sm' onClick={save} disabled={saving}>
            생성
          </Button>
        </div>
      </div>
    </ScrollArea>
  );
}
