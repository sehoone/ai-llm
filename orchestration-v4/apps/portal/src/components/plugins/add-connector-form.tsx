'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { connectorsApi, type Connector } from '@/api/connectors';
import { Input } from '@/components/ui/input';
import { FormActions, FormCard } from './ui';

// MCP 커넥터 추가 폼 (ADR-0022). 폼 상태는 이 컴포넌트가 소유(단일 form 객체).
// 저장 성공 시 onCreated로 생성된 커넥터를 올리고 onClose로 닫는다.
const EMPTY = { name: '', description: '', mcpUrl: '', credential: '' };

export function AddConnectorForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (c: Connector) => void;
}) {
  const [form, setForm] = React.useState(EMPTY);
  const [saving, setSaving] = React.useState(false);
  const set = (patch: Partial<typeof EMPTY>) =>
    setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (!form.name.trim() || !form.mcpUrl.trim()) {
      toast.error('이름과 MCP URL은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      const created = await connectorsApi.create({
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        mcpUrl: form.mcpUrl.trim(),
        credentialRef: form.credential.trim() || undefined,
      });
      onCreated(created);
      onClose();
      toast.success('MCP 커넥터를 추가했습니다.');
    } catch {
      toast.error('추가에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormCard title='MCP 커넥터 추가'>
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
      <Input
        placeholder='MCP URL (예: http://mcp-server/mcp)'
        value={form.mcpUrl}
        onChange={(e) => set({ mcpUrl: e.target.value })}
      />
      <Input
        placeholder='API 키 참조 (sk-… 선택)'
        value={form.credential}
        onChange={(e) => set({ credential: e.target.value })}
      />
      <FormActions
        onCancel={onClose}
        onSave={save}
        saving={saving}
        saveLabel='추가'
      />
    </FormCard>
  );
}
