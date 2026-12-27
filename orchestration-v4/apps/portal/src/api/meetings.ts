import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';
import type { Share, ShareInput } from '@/api/directory';

// 음성 회의록 (V2 포팅). DTO는 생성 스키마 파생(ADR-0003) + axios 경계 camelCase 변환.
// 백엔드 status는 str — 진행 단계 표시(StatusBadge·ProgressView)에 쓰려 리터럴 union으로 좁힌다.
export type MeetingStatus =
  | 'UPLOADED'
  | 'TRANSCRIBING'
  | 'TRANSCRIBED'
  | 'SUMMARIZING'
  | 'COMPLETED'
  | 'SAVED'
  | 'FAILED';

// MinutesContent 계층은 전용 명명 스키마가 없다 — 백엔드가 content를 자유형 dict로 직렬화하므로
// 구조는 프론트가 소유(수기 유지). 상위 MinutesResponse.content만 이 타입으로 override.
export interface ActionItem {
  task: string;
  owner?: string;
  due?: string;
}

export interface DiscussionItem {
  topic: string;
  points?: string[];
  speakers?: string[];
}

export interface MinutesContent {
  title?: string;
  attendees?: string[];
  agenda?: string[];
  discussion?: DiscussionItem[];
  decisions?: string[];
  actionItems?: ActionItem[];
  summary?: string;
  nextSteps?: string[];
}

export type MeetingSummary = Omit<
  Camel<Schemas['MeetingSummary']>,
  'status'
> & {
  status: MeetingStatus;
};
export type MinutesResponse = Omit<
  Camel<Schemas['MinutesResponse']>,
  'content'
> & {
  content: MinutesContent;
};
export type MeetingDetail = Omit<
  Camel<Schemas['MeetingDetailResponse']>,
  'status' | 'minutes'
> & {
  status: MeetingStatus;
  minutes?: MinutesResponse | null;
};
export type Segment = Camel<Schemas['SegmentResponse']>;
export type TranscriptResponse = Camel<Schemas['TranscriptResponse']>;

// multipart 업로드 입력(클라이언트 전용) — DTO가 아니라 FormData 재료라 수기 유지.
export interface CreateMeetingParams {
  file: File | Blob;
  filename?: string;
  title?: string;
  language?: string;
}

export const meetingApi = {
  create: async (
    params: CreateMeetingParams
  ): Promise<{ id: string; status: MeetingStatus }> => {
    const formData = new FormData();
    const filename =
      params.filename ||
      (params.file instanceof File ? params.file.name : 'recording.webm');
    formData.append('file', params.file, filename);
    if (params.title) formData.append('title', params.title);
    if (params.language) formData.append('language', params.language);
    const res = await api.post('v1/meetings', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data;
  },

  list: async (): Promise<MeetingSummary[]> => {
    const res = await api.get<{ items: MeetingSummary[] }>('v1/meetings');
    return res.data.items;
  },

  get: async (id: string): Promise<MeetingDetail> => {
    const res = await api.get<MeetingDetail>(`v1/meetings/${id}`);
    return res.data;
  },

  getTranscript: async (id: string): Promise<TranscriptResponse> => {
    const res = await api.get<TranscriptResponse>(
      `v1/meetings/${id}/transcript`
    );
    return res.data;
  },

  getAudioBlob: async (id: string): Promise<Blob> => {
    const res = await api.get(`v1/meetings/${id}/audio`, {
      responseType: 'blob',
    });
    return res.data as Blob;
  },

  updateSpeakers: async (id: string, mapping: Record<string, string>) => {
    await api.patch(`v1/meetings/${id}/speakers`, { mapping });
  },

  updateMinutes: async (
    id: string,
    content: MinutesContent,
    summary?: string
  ): Promise<MinutesResponse> => {
    const res = await api.patch<MinutesResponse>(`v1/meetings/${id}/minutes`, {
      content,
      summary,
    });
    return res.data;
  },

  regenerate: async (id: string): Promise<MinutesResponse> => {
    const res = await api.post<MinutesResponse>(`v1/meetings/${id}/regenerate`);
    return res.data;
  },

  publish: async (
    id: string
  ): Promise<{ publicToken: string; artifactId: string }> => {
    const res = await api.post(`v1/meetings/${id}/publish`);
    return res.data;
  },

  remove: async (id: string) => {
    await api.delete(`v1/meetings/${id}`);
  },

  // 개인 공유 (ADR-0037 §C3)
  listShared: async (): Promise<MeetingSummary[]> => {
    const res = await api.get<{ items: MeetingSummary[] }>('v1/meetings/shared');
    return res.data.items;
  },
  listShares: async (id: string): Promise<Share[]> =>
    (await api.get<Share[]>(`v1/meetings/${id}/shares`)).data,
  setShares: async (id: string, grants: ShareInput[]): Promise<Share[]> =>
    (await api.put<Share[]>(`v1/meetings/${id}/shares`, { grants })).data,
};
