'use client';

import * as React from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useArtifactStore } from '@/stores/artifact-store';
import { useChatStore } from '@/stores/chat-store';
import { useChat } from '@/hooks/use-chat';
import { useTenantRouter } from '@/components/tenant-nav';
import { usePageHeader } from '@/hooks/use-page-header';
import { ArtifactPanel } from '@/components/chat/artifact-panel';
import { ChatMessages } from '@/components/chat/chat-messages';
import { Composer } from '@/components/chat/composer';
import {
  ChatHeaderActions,
  ChatHeaderTitle,
} from '@/components/chat/header-slot';

function ChatView() {
  const {
    newChat,
    send,
    regenerate,
    stop,
    selectSession,
    selectAssistant,
    openProject,
    submitApproval,
    submitClarification,
  } = useChat();
  // 활성 컨텍스트를 URL에 유지한다 — 새로고침·링크 공유 시 복원한다. 신뢰 원천은 여전히 in-memory
  // 스토어지만, URL이 콜드 로드의 복원 키가 된다. 기존 대화는 경로(`/chat/<id>`)로, 아직 세션이 없는
  // "새 대화" 컨텍스트는 쿼리(어시스턴트 `?a=`·프로젝트 `?p=`)로 표현한다. 우선순위: 경로 id > a > p.
  // `/chat`과 `/chat/<id>`는 옵셔널 catch-all 단일 라우트라 id가 바뀌어도 리마운트되지 않는다(전송 중
  // 스트리밍·중단 핸들 유지).
  const params = useParams<{ id?: string[] }>();
  const conversationId = params.id?.[0];
  const searchParams = useSearchParams();
  const router = useTenantRouter();
  const assistantParam = searchParams.get('a');
  const projectParam = searchParams.get('p');
  React.useEffect(() => {
    // 각 핸들러의 내부 가드가 이미 같은 상태·전송 중이면 무시한다(중복 로드·리셋 방지).
    if (conversationId) {
      void selectSession(conversationId); // conversationId = chat_session.public_id
    } else if (assistantParam) {
      void selectAssistant(assistantParam);
    } else if (projectParam) {
      openProject(projectParam);
    }
  }, [
    conversationId,
    assistantParam,
    projectParam,
    selectSession,
    selectAssistant,
    openProject,
  ]);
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
        // 일반 새 대화(카탈로그)로 — 프로젝트·어시스턴트 컨텍스트 해제 + URL 초기화.
        useChatStore.getState().setActiveProjectId(null);
        newChat();
        router.replace('/chat');
        setDraft('');
        textareaRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newChat, router]);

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

// useSearchParams는 Suspense 경계를 요구한다(Next.js app router). 빈 폴백으로 감싼다.
export default function ChatPage() {
  return (
    <React.Suspense fallback={null}>
      <ChatView />
    </React.Suspense>
  );
}
