'use client';

import * as React from 'react';
import { useArtifactStore } from '@/stores/artifact-store';
import { useChatStore } from '@/stores/chat-store';
import { useChat } from '@/hooks/use-chat';
import { usePageHeader } from '@/hooks/use-page-header';
import { ArtifactPanel } from '@/components/chat/artifact-panel';
import { ChatMessages } from '@/components/chat/chat-messages';
import { Composer } from '@/components/chat/composer';
import {
  ChatHeaderActions,
  ChatHeaderTitle,
} from '@/components/chat/header-slot';

export default function ChatPage() {
  const {
    newChat,
    send,
    regenerate,
    stop,
    submitApproval,
    submitClarification,
  } = useChat();
  const panelOpen = useArtifactStore((s) => s.panelOpen);
  // "일반 대화"는 어시스턴트를 골라야 시작한다(자유 대화 없음). 카탈로그 상태
  // (활성 세션·어시스턴트·프로젝트 모두 없음)에서는 컴포저를 숨겨 자유 입력을 막는다. 접근 가능한
  // 어시스턴트가 없는 사용자는 카탈로그가 비어 아무것도 시작할 수 없다(서버도 create_session에서 강제).
  const activeId = useChatStore((s) => s.activeId);
  const activeAssistantId = useChatStore((s) => s.activeAssistantId);
  const activeProjectId = useChatStore((s) => s.activeProjectId);
  const composerVisible =
    activeId != null || activeAssistantId != null || activeProjectId != null;
  const [draft, setDraft] = React.useState('');
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  // 단축키: ⌘/Ctrl+K → 새 대화 + 입력창 포커스
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        newChat();
        setDraft('');
        textareaRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newChat]);

  function handleSubmit(files: File[] = []) {
    const t = draft.trim();
    if (!t && files.length === 0) return;
    setDraft('');
    void send(t, files);
  }

  function pickPrompt(p: string) {
    setDraft(p);
    textareaRef.current?.focus();
  }

  // 공통 AppHeader에 chat 슬롯(동적 제목·새 대화) 주입. 조각은 스스로 chat-store를 구독하므로 deps 불필요.
  usePageHeader(
    { title: <ChatHeaderTitle />, actions: <ChatHeaderActions /> },
    []
  );

  // 셸이 사이드바·헤더를 담당. 여기선 본문(메시지+입력) + 아티팩트 패널만.
  return (
    <div className='flex min-h-0 flex-1'>
      <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
        <ChatMessages
          onRegenerate={regenerate}
          onPickPrompt={pickPrompt}
          onApprovalDecision={submitApproval}
          onClarify={submitClarification}
        />
        {composerVisible && (
          <Composer
            value={draft}
            onChange={setDraft}
            onSubmit={handleSubmit}
            onStop={stop}
            textareaRef={textareaRef}
          />
        )}
      </div>

      {panelOpen && <ArtifactPanel />}
    </div>
  );
}
