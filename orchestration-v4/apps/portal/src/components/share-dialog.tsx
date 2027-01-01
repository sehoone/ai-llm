'use client';

import * as React from 'react';
import { Check, Search, Share2, Users } from 'lucide-react';
import { toast } from 'sonner';
import {
  directoryApi,
  type DirectoryOrganization,
  type DirectoryUser,
  type Share,
  type ShareInput,
} from '@/api/directory';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

// 개인 공유 다이얼로그 (ADR-0037 §C3) — 전 리소스 재사용.
// 테넌트 디렉터리(동료·그룹)에서 공유 대상을 고르고 레벨(view/edit)을 정한다. 팝업이지만
// 리소스별 공유는 소유자의 경량 작업이라 중앙 관리 화면(admin 마스터-디테일)과 성격이 다르다.
type Level = 'view' | 'edit';
type Key = string; // `${subjectType}:${subjectId}`

function keyOf(subjectType: string, subjectId: string): Key {
  return `${subjectType}:${subjectId}`;
}

export function ShareDialog({
  title,
  open,
  onClose,
  load,
  save,
  allowEdit = true,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  load: () => Promise<Share[]>;
  save: (grants: ShareInput[]) => Promise<void>;
  allowEdit?: boolean;
}) {
  const [users, setUsers] = React.useState<DirectoryUser[]>([]);
  const [groups, setGroups] = React.useState<DirectoryOrganization[]>([]);
  const [levels, setLevels] = React.useState<Map<Key, Level>>(new Map());
  const [query, setQuery] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    Promise.all([
      directoryApi.users().catch(() => []),
      directoryApi.organizations().catch(() => []),
      load().catch(() => [] as Share[]),
    ])
      .then(([us, gs, shares]) => {
        if (cancelled) return;
        setUsers(us);
        setGroups(gs);
        const next = new Map<Key, Level>();
        for (const s of shares) {
          if (!s.subjectId) continue;
          next.set(
            keyOf(s.subjectType, s.subjectId),
            (s.accessLevel as Level) ?? 'view'
          );
        }
        setLevels(next);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, load]);

  function toggle(key: Key) {
    setLevels((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, 'view');
      return next;
    });
  }
  function setLevel(key: Key, level: Level) {
    setLevels((prev) => new Map(prev).set(key, level));
  }

  async function handleSave() {
    setSaving(true);
    try {
      const grants: ShareInput[] = [...levels.entries()].map(([key, level]) => {
        const [subjectType, subjectId] = key.split(/:(.+)/);
        return {
          subjectType,
          subjectId,
          accessLevel: allowEdit ? level : 'view',
        };
      });
      await save(grants);
      toast.success('공유 설정을 저장했습니다.');
      setLoading(true); // 다음 오픈 시 다시 로딩 표시
      onClose();
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  const q = query.trim().toLowerCase();
  const filteredUsers = q
    ? users.filter(
        (u) =>
          u.username.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q)
      )
    : users;
  const filteredGroups = q
    ? groups.filter((g) => g.name.toLowerCase().includes(q))
    : groups;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setLoading(true); // 다음 오픈 시 다시 로딩 표시
          onClose();
        }
      }}
    >
      <DialogContent className='max-w-lg'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <Share2 className='size-4' /> &ldquo;{title}&rdquo; 공유
          </DialogTitle>
          <DialogDescription>
            같은 회사 동료·조직에게 공유합니다.{' '}
            {allowEdit ? 'edit는 협업, view는 열람입니다.' : '열람 공유만 가능합니다.'}
          </DialogDescription>
        </DialogHeader>

        <div className='relative'>
          <Search className='absolute top-2.5 left-2 size-4 text-muted-foreground' />
          <Input
            className='pl-8'
            placeholder='동료·조직 검색…'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className='max-h-[50vh] space-y-1 overflow-y-auto'>
          {loading && (
            <p className='py-8 text-center text-sm text-muted-foreground'>
              불러오는 중…
            </p>
          )}

          {!loading &&
            filteredGroups.map((g) => {
              const key = keyOf('organization', g.id);
              return (
                <Row
                  key={key}
                  label={g.name}
                  sub={`조직 · ${g.memberCount}명`}
                  icon={<Users className='size-4 text-muted-foreground' />}
                  on={levels.has(key)}
                  level={levels.get(key) ?? 'view'}
                  allowEdit={allowEdit}
                  onToggle={() => toggle(key)}
                  onLevel={(l) => setLevel(key, l)}
                />
              );
            })}

          {!loading &&
            filteredUsers.map((u) => {
              const key = keyOf('user', String(u.id));
              return (
                <Row
                  key={key}
                  label={u.username}
                  sub={u.email}
                  on={levels.has(key)}
                  level={levels.get(key) ?? 'view'}
                  allowEdit={allowEdit}
                  onToggle={() => toggle(key)}
                  onLevel={(l) => setLevel(key, l)}
                />
              );
            })}

          {!loading && filteredUsers.length === 0 && filteredGroups.length === 0 && (
            <p className='py-8 text-center text-sm text-muted-foreground'>
              공유할 대상이 없습니다.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant='outline' onClick={onClose} disabled={saving}>
            닫기
          </Button>
          <Button onClick={handleSave} disabled={saving || loading}>
            저장 ({levels.size})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  label,
  sub,
  icon,
  on,
  level,
  allowEdit,
  onToggle,
  onLevel,
}: {
  label: string;
  sub: string;
  icon?: React.ReactNode;
  on: boolean;
  level: Level;
  allowEdit: boolean;
  onToggle: () => void;
  onLevel: (level: Level) => void;
}) {
  return (
    <div
      className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm transition ${
        on ? 'border-primary bg-primary/5' : 'border-border'
      }`}
    >
      <button
        onClick={onToggle}
        className='flex min-w-0 flex-1 items-center gap-2 text-start'
      >
        <span
          className={`flex size-4 shrink-0 items-center justify-center rounded border ${
            on ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40'
          }`}
        >
          {on && <Check className='size-3' />}
        </span>
        {icon}
        <span className='min-w-0 truncate'>
          {label}
          <span className='ml-1 text-xs text-muted-foreground'>· {sub}</span>
        </span>
      </button>
      {on && allowEdit && (
        <select
          className='rounded-md border bg-background px-2 py-1 text-xs'
          value={level}
          onChange={(e) => onLevel(e.target.value as Level)}
        >
          <option value='view'>view</option>
          <option value='edit'>edit</option>
        </select>
      )}
    </div>
  );
}
