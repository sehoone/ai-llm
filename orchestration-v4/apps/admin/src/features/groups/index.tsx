'use client';

import { useCallback, useEffect, useState } from 'react';
import { UsersRound, Plus, Trash2, Pencil, X, Check } from 'lucide-react';
import { toast } from 'sonner';
import { groupsApi, type Group, type CreateGroupData } from '@/api/groups';
import { usersApi } from '@/api/users';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { User } from '@/features/users/data/schema';

// 사용자 그룹 (ADR-0034) — 공용 접근 제어 primitive(부서·팀). 어시스턴트 등 리소스 가시성 grant의 subject.
export function Groups() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [creating, setCreating] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [gs, us] = await Promise.all([
        groupsApi.list(),
        usersApi.list().catch(() => []),
      ]);
      setGroups(gs);
      setUsers(us);
    } catch {
      toast.error('그룹 데이터를 불러오지 못했습니다.');
    }
  }, []);
  useEffect(() => {
    // 마운트 시 1회 로드 — 의도된 패턴(향후 react-query 전환 대상)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function remove(g: Group) {
    if (
      !window.confirm(
        `"${g.name}" 그룹을 삭제할까요? 멤버십·관련 가시성 grant도 정리됩니다.`
      )
    )
      return;
    try {
      await groupsApi.remove(g.id);
      setGroups((prev) => prev.filter((x) => x.id !== g.id));
    } catch {
      toast.error('삭제에 실패했습니다.');
    }
  }

  return (
    <div className='mx-auto w-full max-w-3xl p-6'>
      <div className='mb-6 flex items-center gap-2'>
        <UsersRound className='size-5' />
        <h1 className='text-xl font-semibold'>사용자 그룹</h1>
      </div>

      <div className='space-y-3'>
        <div className='flex justify-end'>
          <Button size='sm' onClick={() => setCreating((v) => !v)}>
            <Plus /> 새 그룹
          </Button>
        </div>

        {creating && (
          <GroupForm
            onCancel={() => setCreating(false)}
            onSaved={async () => {
              setCreating(false);
              await load();
            }}
          />
        )}

        {groups.map((g) =>
          editId === g.id ? (
            <GroupForm
              key={g.id}
              group={g}
              users={users}
              onCancel={() => setEditId(null)}
              onSaved={async () => {
                setEditId(null);
                await load();
              }}
            />
          ) : (
            <div key={g.id} className='rounded-xl border bg-card p-4'>
              <div className='flex items-start gap-3'>
                <UsersRound className='size-5 shrink-0 text-muted-foreground' />
                <div className='min-w-0 flex-1'>
                  <div className='flex items-center gap-2'>
                    <span className='truncate font-medium'>{g.name}</span>
                    <Badge variant='secondary'>멤버 {g.memberCount}명</Badge>
                  </div>
                  {g.description && (
                    <div className='truncate text-xs text-muted-foreground'>
                      {g.description}
                    </div>
                  )}
                </div>
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() => setEditId(g.id)}
                  aria-label='편집'
                >
                  <Pencil className='size-4' />
                </Button>
                <button
                  onClick={() => remove(g)}
                  className='text-muted-foreground transition hover:text-destructive'
                  aria-label='삭제'
                >
                  <Trash2 className='size-4' />
                </button>
              </div>
            </div>
          )
        )}

        {groups.length === 0 && !creating && (
          <p className='py-16 text-center text-sm text-muted-foreground'>
            그룹이 없습니다. 그룹으로 부서·팀을 묶어 어시스턴트 가시성을 부여할
            수 있습니다.
          </p>
        )}
      </div>
    </div>
  );
}

// ── 그룹 생성/편집 폼 (메타 + 멤버십) ────────────────────────────────────────
function GroupForm({
  group,
  users = [],
  onCancel,
  onSaved,
}: {
  group?: Group;
  users?: User[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [members, setMembers] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);

  // 편집 시 기존 멤버 로드.
  useEffect(() => {
    if (!group) return;
    groupsApi
      .getMembers(group.id)
      .then((ids) => setMembers(new Set(ids)))
      .catch(() => {
        /* 멤버 로드 실패는 무시 */
      });
  }, [group]);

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
      const payload: CreateGroupData = {
        name: name.trim(),
        description: description.trim() || undefined,
      };
      const saved = group
        ? await groupsApi.update(group.id, payload)
        : await groupsApi.create(payload);
      await groupsApi.setMembers(saved.id, Array.from(members));
      toast.success(group ? '수정했습니다.' : '그룹을 생성했습니다.');
      await onSaved();
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='space-y-3 rounded-xl border bg-card p-4'>
      <Input
        placeholder='그룹 이름'
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Textarea
        placeholder='설명 (선택)'
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
      />

      {group && (
        <div className='space-y-2 rounded-lg border border-dashed p-3'>
          <span className='text-sm font-medium'>멤버 ({members.size}명)</span>
          <div className='max-h-60 space-y-1 overflow-y-auto'>
            {users.map((u) => {
              const id = Number(u.id);
              const on = members.has(id);
              return (
                <button
                  key={String(u.id)}
                  onClick={() => toggleMember(id)}
                  className={`flex w-full items-center justify-between rounded-md border px-3 py-1.5 text-start text-sm transition ${
                    on
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:bg-accent'
                  }`}
                >
                  <span className='truncate'>
                    {u.username}{' '}
                    <span className='text-xs text-muted-foreground'>
                      · {u.email}
                    </span>
                  </span>
                  {on && <Check className='size-4 text-primary' />}
                </button>
              );
            })}
            {users.length === 0 && (
              <p className='text-xs text-muted-foreground'>
                사용자가 없습니다.
              </p>
            )}
          </div>
        </div>
      )}
      {!group && (
        <p className='text-xs text-muted-foreground'>
          그룹을 먼저 생성한 뒤 편집에서 멤버를 추가하세요.
        </p>
      )}

      <div className='flex justify-end gap-2'>
        <Button variant='outline' onClick={onCancel} disabled={saving}>
          <X className='size-4' /> 취소
        </Button>
        <Button onClick={save} disabled={saving}>
          {group ? '저장' : '생성'}
        </Button>
      </div>
    </div>
  );
}
