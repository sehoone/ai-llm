/* eslint-disable @typescript-eslint/no-explicit-any */
import api from '@/api/axios'
import { postStream } from '@/lib/sse'
import { keysToCamel, keysToSnake } from '@/lib/case'
import type { Camel, Schemas } from '@/types/contracts'

// ── Graph definition (camel; node.data는 자유형 opaque) ─────────────────────────

export interface WorkflowNode {
  id: string
  type: string
  position: { x: number; y: number }
  data: Record<string, any>
}

export interface WorkflowEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string
  targetHandle?: string
}

export interface WorkflowDefinition {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
}

// ── REST 응답 — 생성 스키마 파생 + axios 경계 camelCase 변환(ADR-0003) ──────────

export type Workflow = Camel<Schemas['WorkflowResponse']>
export type WorkflowListItem = Camel<Schemas['WorkflowListItem']>
export type NodeExecution = Camel<Schemas['NodeExecutionResponse']>
export type WorkflowExecution = Camel<Schemas['WorkflowExecutionResponse']>
export type ExecutionListItem = Camel<Schemas['ExecutionListItem']>
export type WorkflowSchedule = Camel<Schemas['WorkflowScheduleResponse']>
export type NodeType = Camel<Schemas['NodeTypeResponse']>
export type WorkflowEndpoint = Camel<Schemas['WorkflowEndpointResponse']>

export type ExecutionStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

// ── SSE Event Types (camel; runStream 핸들러에서 keysToCamel 변환) ──────────────
// 실행 스트림은 axios onDownloadProgress로 받아(응답 인터셉터 밖) 핸들러에서 직접 camel 변환한다.
// inputData/outputData 값은 자유형 dict라 opaque 보존.
export type SSEEvent =
  | { type: 'node_start'; nodeId: string; nodeType: string; inputData: Record<string, any> }
  | { type: 'node_complete'; nodeId: string; nodeType: string; outputData: Record<string, any> }
  | { type: 'node_failed'; nodeId: string; nodeType: string; error: string }
  | { type: 'node_skipped'; nodeId: string }
  | { type: 'execution_complete'; executionId: string; outputData: Record<string, any> }
  | { type: 'execution_failed'; executionId: string; error: string }

// ── API Service — 요청 바디는 camel(인터셉터가 snake화, inputData는 opaque 보존) ──

export const workflowApi = {
  list: async (limit = 50, offset = 0): Promise<WorkflowListItem[]> =>
    (await api.get('v1/workflows', { params: { limit, offset } })).data,

  get: async (id: string): Promise<Workflow> => (await api.get(`v1/workflows/${id}`)).data,

  create: async (data: { name: string; description?: string; definition?: WorkflowDefinition }): Promise<Workflow> =>
    (await api.post('v1/workflows', data)).data,

  update: async (
    id: string,
    data: { name?: string; description?: string; definition?: WorkflowDefinition; isPublished?: boolean }
  ): Promise<Workflow> => (await api.put(`v1/workflows/${id}`, data)).data,

  remove: async (id: string): Promise<void> => {
    await api.delete(`v1/workflows/${id}`)
  },

  togglePublish: async (id: string): Promise<Workflow> =>
    (await api.patch(`v1/workflows/${id}/publish`)).data,

  getNodeTypes: async (): Promise<NodeType[]> => (await api.get('v1/workflows/node-types')).data,

  run: async (workflowId: string, inputData: Record<string, any>): Promise<WorkflowExecution> =>
    (await api.post(`v1/workflows/${workflowId}/executions`, { inputData })).data,

  listExecutions: async (workflowId: string): Promise<ExecutionListItem[]> =>
    (await api.get(`v1/workflows/${workflowId}/executions`)).data,

  getExecution: async (executionId: string): Promise<WorkflowExecution> =>
    (await api.get(`v1/workflows/executions/${executionId}`)).data,

  manageWebhook: async (workflowId: string, action: 'generate' | 'revoke'): Promise<{ webhookToken: string | null }> =>
    (await api.patch(`v1/workflows/${workflowId}/webhook`, null, { params: { action } })).data,

  listSchedules: async (workflowId: string): Promise<WorkflowSchedule[]> =>
    (await api.get(`v1/workflows/${workflowId}/schedules`)).data,

  createSchedule: async (
    workflowId: string,
    data: { label?: string; cronExpr: string; inputData?: Record<string, any> }
  ): Promise<WorkflowSchedule> => (await api.post(`v1/workflows/${workflowId}/schedules`, data)).data,

  updateSchedule: async (
    workflowId: string,
    scheduleId: string,
    data: Partial<{ label: string; cronExpr: string; inputData: Record<string, any>; isActive: boolean }>
  ): Promise<WorkflowSchedule> =>
    (await api.patch(`v1/workflows/${workflowId}/schedules/${scheduleId}`, data)).data,

  deleteSchedule: async (workflowId: string, scheduleId: string): Promise<void> => {
    await api.delete(`v1/workflows/${workflowId}/schedules/${scheduleId}`)
  },

  listEndpoints: async (workflowId: string): Promise<WorkflowEndpoint[]> =>
    (await api.get(`v1/workflows/${workflowId}/endpoints`)).data,

  createEndpoint: async (
    workflowId: string,
    data: { path: string; method: string; description?: string; isActive?: boolean }
  ): Promise<WorkflowEndpoint> => (await api.post(`v1/workflows/${workflowId}/endpoints`, data)).data,

  updateEndpoint: async (
    workflowId: string,
    endpointId: string,
    data: Partial<{ path: string; method: string; description: string; isActive: boolean }>
  ): Promise<WorkflowEndpoint> =>
    (await api.put(`v1/workflows/${workflowId}/endpoints/${endpointId}`, data)).data,

  deleteEndpoint: async (workflowId: string, endpointId: string): Promise<void> => {
    await api.delete(`v1/workflows/${workflowId}/endpoints/${endpointId}`)
  },

  // SSE 실행 스트림 — 전송은 공용 postStream(fetch, ADR-0011). SSEEvent는 여기서 camel 변환.
  runStream: (
    workflowId: string,
    inputData: Record<string, any>,
    onEvent: (event: SSEEvent) => void,
    onDone: () => void,
    onError: (err: string) => void
  ): (() => void) => {
    const controller = new AbortController()
    let aborted = false

    postStream(
      `v1/workflows/${workflowId}/executions/stream`,
      keysToSnake({ inputData }),
      (_event, data) => onEvent(keysToCamel<SSEEvent>(data)),
      {
        signal: controller.signal,
        onUnauthorized: () => onError('인증이 만료되었습니다. 다시 로그인하세요.'),
        onHttpError: () => onError('실행 요청에 실패했습니다.'),
        onNetworkError: () => onError('네트워크 오류가 발생했습니다.'),
        onAbort: () => {
          aborted = true
        },
      }
    ).then(() => {
      if (!aborted) onDone()
    })

    return () => controller.abort()
  },
}
