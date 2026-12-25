import type { Camel, Schemas } from '@/types/contracts';
import api from '@/api/axios';

// connector 도메인 (ADR-0022). 사내 MCP 서버 등록. 도구 로드/위험도는 engine/agent.
// NOTE: 라이브 대화 tool-calling 그래프 wiring은 후속 — 현재는 등록·미리보기까지.
const BASE = 'v1/connectors';

export type Connector = Camel<Schemas['ConnectorResponse']>;
export type ConnectorTool = Camel<Schemas['ConnectorToolItem']>;

export const connectorsApi = {
  list: async (): Promise<Connector[]> =>
    (await api.get<Connector[]>(BASE)).data,
  get: async (id: string): Promise<Connector> =>
    (await api.get<Connector>(`${BASE}/${id}`)).data,
  create: async (body: {
    name: string;
    description?: string;
    mcpUrl: string;
    credentialRef?: string;
    enabled?: boolean;
  }): Promise<Connector> => (await api.post<Connector>(BASE, body)).data,
  update: async (
    id: string,
    body: Partial<{
      name: string;
      description: string;
      mcpUrl: string;
      credentialRef: string;
      enabled: boolean;
    }>
  ): Promise<Connector> =>
    (await api.put<Connector>(`${BASE}/${id}`, body)).data,
  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },
  previewTools: async (id: string): Promise<ConnectorTool[]> =>
    (await api.get<ConnectorTool[]>(`${BASE}/${id}/tools`)).data,
};
