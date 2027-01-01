// 관리자 대화 이력(chat-history) 화면 전용 타입.
// 대화형 챗·아티팩트 화면은 portal로 이관(ADR-0020) — admin은 이력·첨부 다운로드만 사용한다.

export interface AttachmentMeta {
  id: number;
  filename: string;
  contentType: string;
  fileSize: number;
}

export interface ChatHistoryResponse {
  id: number;
  sessionId: string;
  userEmail: string;
  question: string;
  answer: string;
  createdAt: string;
  sessionName: string | null;
  attachments: AttachmentMeta[];
}

export interface ChatHistoryListResponse {
  items: ChatHistoryResponse[];
  total: number;
}
