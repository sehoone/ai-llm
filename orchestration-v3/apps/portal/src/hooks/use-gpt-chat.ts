'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { gptsApi, streamGptChat, type CustomGpt, type GptMessage } from '@/api/gpts';

// 커스텀 GPT 단일 세션 챗 오케스트레이션 — 로드·전송·중단. chat의 use-chat와 같은 분리 패턴이되
// 전역 사이드바가 없는 단일 세션이라 상태는 훅 로컬(zustand 불요). 컴포넌트는 표시만 담당.
export function useGptChat(id: string) {
  const [gpt, setGpt] = React.useState<CustomGpt | null>(null);
  const [sessionId, setSessionId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<GptMessage[]>([]);
  const [sending, setSending] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  // send가 최신 메시지 배열을 stale closure 없이 읽도록 ref로 미러링.
  const messagesRef = React.useRef<GptMessage[]>([]);
  React.useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [g, s] = await Promise.all([gptsApi.get(id), gptsApi.createSession(id)]);
        if (cancelled) return;
        setGpt(g);
        setSessionId(s.session_id);
      } catch {
        if (!cancelled) toast.error('GPT를 불러오지 못했습니다.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const send = React.useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || sending || !sessionId) return;
      setSending(true);
      const next: GptMessage[] = [...messagesRef.current, { role: 'user', content: text }];
      setMessages([...next, { role: 'assistant', content: '' }]);
      const controller = new AbortController();
      abortRef.current = controller;
      await streamGptChat(
        id,
        { session_id: sessionId, messages: next },
        {
          onContent: (t) =>
            setMessages((prev) => {
              const n = [...prev];
              n[n.length - 1] = { ...n[n.length - 1], content: n[n.length - 1].content + t };
              return n;
            }),
          onError: (d) => toast.error(d),
        },
        controller.signal
      );
      setSending(false);
      abortRef.current = null;
    },
    [id, sessionId, sending]
  );

  const stop = React.useCallback(() => {
    abortRef.current?.abort();
    setSending(false);
  }, []);

  return { gpt, messages, sending, send, stop };
}
