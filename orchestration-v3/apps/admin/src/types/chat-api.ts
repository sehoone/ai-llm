export interface FileAttachment {
  filename: string;
  contentType: string;
  data: string; // Base64 — realtime send only
}

export interface AttachmentMeta {
  id: number;
  filename: string;
  contentType: string;
  fileSize: number;
}

export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
  files?: FileAttachment[]; // realtime send (base64)
  attachments?: AttachmentMeta[]; // history (metadata only)
  createdAt?: string;
}

export interface ChatRequest {
  sessionId: string;
  messages: Message[];
  isDeepThinking?: boolean;
  ragGroup?: string;
  llmResourceId?: number;
}

export interface ChatResponse {
  messages: Message[];
}

export type StreamEventType =
  'content' | 'title' | 'artifact_start' | 'artifact_delta' | 'artifact_end';

export interface StreamResponse {
  content: string;
  done: boolean;
  type?: StreamEventType;
  title?: string;
  artifactId?: string;
  artifactType?: string;
  artifactTitle?: string;
  version?: number;
}

/** The six supported artifact content types. */
export type ArtifactType =
  | 'text/html'
  | 'application/vnd.react'
  | 'image/svg+xml'
  | 'application/vnd.mermaid'
  | 'text/markdown'
  | 'application/vnd.code';

/** A streaming/open artifact held in the client store (keyed by identifier). */
export interface ArtifactState {
  identifier: string;
  type: string;
  title: string;
  content: string;
  version: number;
  isStreaming: boolean;
  serverId?: string; // artifact.id (uuid), resolved after stream completes
}

/** Discriminated artifact events surfaced to the chat stream consumer. */
export type ArtifactStreamEvent =
  | { kind: 'start'; identifier: string; type: string; title: string }
  | { kind: 'delta'; identifier: string; text: string }
  | { kind: 'end'; identifier: string; version?: number };

export interface ArtifactSummary {
  id: string;
  sessionId: string;
  identifier: string;
  artifactType: string;
  title: string;
  currentVersion: number;
  isPublished: boolean;
  publicToken?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactDetail extends ArtifactSummary {
  content: string;
}

export interface ArtifactVersionItem {
  version: number;
  content: string;
  createdAt: string;
}

export interface ChatSession {
  sessionId: string;
  name: string | null;
  createdAt?: string;
}

/** One tool call awaiting user approval (ADR-0008 HITL). */
export interface ApprovalRequestItem {
  toolCallId: string;
  name: string;
  args: Record<string, unknown>;
  tier: string;
  allowEdit: boolean;
  reason?: string | null;
}

/** `event: approval_required` payload — graph paused on CONFIRM-tier tool calls. */
export interface ApprovalRequiredEvent {
  type: string;
  groupKey: string;
  requests: ApprovalRequestItem[];
}

/** A single approve/reject decision submitted back to resume the graph. */
export interface ApprovalDecision {
  toolCallId: string;
  approved: boolean;
  args?: Record<string, unknown>;
}

/** Server progress phase before the first assistant token (ADR-0011 §5). */
export type StreamPhase = 'uploading' | 'extracting' | 'thinking';

/** Callbacks for a chat SSE run (send message or resume after approval). */
export interface ChatStreamCallbacks {
  /** Progress phase before the first token (attachment upload/extraction/thinking). */
  onStatus?: (phase: StreamPhase, filename?: string | null) => void;
  /** Streamed assistant token delta — append to the current assistant bubble (ADR-0011). */
  onContent: (delta: string) => void;
  /** Complete non-streamed message (tool result, or assistant fallback for non-streaming models). */
  onMessage: (msg: {
    role: string;
    content: string;
    tool_calls?: unknown[];
  }) => void;
  /** Artifact lifecycle events — drive the canvas store (ADR-0013). */
  onArtifact: (event: ArtifactStreamEvent) => void;
  onApprovalRequired: (ev: ApprovalRequiredEvent) => void;
  /** Session title auto-generated on the first exchange. */
  onTitle: (title: string) => void;
  onDone: () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onError: (error: any) => void;
}

export interface CreateSessionResponse {
  sessionId: string;
  name: string | null;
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
