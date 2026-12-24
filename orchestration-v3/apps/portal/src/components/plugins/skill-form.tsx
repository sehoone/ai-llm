'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { skillsApi, type Skill } from '@/api/skills';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { COLORS, FormActions, FormCard, ICON_NAMES, skillIconEl } from './ui';

// 스킬(지침 프리셋) 추가·편집 폼 (ADR-0024). editing이 있으면 편집, 없으면 생성.
// 폼 상태는 이 컴포넌트가 소유(단일 form 객체). 저장 성공 시 onSaved(skill, isEdit).
export function SkillForm({
  editing,
  onClose,
  onSaved,
}: {
  editing: Skill | null;
  onClose: () => void;
  onSaved: (skill: Skill, isEdit: boolean) => void;
}) {
  const [form, setForm] = React.useState({
    name: editing?.name ?? '',
    description: editing?.description ?? '',
    body: editing?.body ?? '',
    icon: editing?.icon ?? 'sparkles',
    color: editing?.color ?? COLORS[0],
  });
  const [saving, setSaving] = React.useState(false);
  const set = (patch: Partial<typeof form>) =>
    setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (!form.name.trim() || !form.body.trim()) {
      toast.error('이름과 지침 본문은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        body: form.body.trim(),
        icon: form.icon,
        color: form.color,
      };
      const saved = editing
        ? await skillsApi.update(editing.id, payload)
        : await skillsApi.create(payload);
      onSaved(saved, editing !== null);
      onClose();
      toast.success('스킬을 저장했습니다.');
    } catch {
      toast.error('저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormCard title={editing ? '스킬 편집' : '스킬 추가'}>
      <Input
        placeholder='이름'
        value={form.name}
        onChange={(e) => set({ name: e.target.value })}
      />
      <Input
        placeholder='설명 (선택)'
        value={form.description}
        onChange={(e) => set({ description: e.target.value })}
      />
      <Textarea
        placeholder="지침 본문 — 예: '항상 정중한 비즈니스 톤으로 답하라.'"
        rows={5}
        value={form.body}
        onChange={(e) => set({ body: e.target.value })}
      />
      <div className='flex flex-wrap items-center gap-4'>
        <div className='flex items-center gap-1.5'>
          <span className='text-xs text-muted-foreground'>아이콘</span>
          {ICON_NAMES.map((n) => (
            <button
              key={n}
              type='button'
              onClick={() => set({ icon: n })}
              aria-label={n}
              className={`rounded-md border p-1.5 transition hover:bg-accent ${
                form.icon === n ? 'border-ring bg-accent' : 'border-transparent'
              }`}
            >
              {skillIconEl(n, form.color)}
            </button>
          ))}
        </div>
        <div className='flex items-center gap-1.5'>
          <span className='text-xs text-muted-foreground'>색상</span>
          {COLORS.map((c) => (
            <button
              key={c}
              type='button'
              onClick={() => set({ color: c })}
              aria-label={c}
              className={`size-5 rounded-full transition ${
                form.color === c ? 'ring-2 ring-offset-2 ring-offset-card' : ''
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
      </div>
      <FormActions
        onCancel={onClose}
        onSave={save}
        saving={saving}
        saveLabel='저장'
      />
    </FormCard>
  );
}
