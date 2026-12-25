import { z } from 'zod';

// LLM 리소스 폼 값 — 백엔드 LlmResource{Create,Update}Request와 동일한 snake_case.
// 응답 행 타입은 api 모듈의 LlmResource(Schemas 파생)를 쓴다.
export const llmResourceSchema = z.object({
  id: z.number().optional(),
  name: z.string().min(1, { message: 'Name is required' }),
  resourceType: z.enum(['chat', 'embedding']).default('chat'),
  modelName: z.string().optional(),
  provider: z.string().min(1, { message: 'Provider is required' }),
  apiBase: z.string().url({ message: 'Invalid URL' }),
  // apiKey: 생성/수정 폼에서만 사용, 서버 응답에는 포함되지 않음 (보안). 빈 문자열은 undefined로 취급.
  apiKey: z
    .string()
    .optional()
    .transform((v) => (v === '' ? undefined : v)),
  deploymentName: z.string().optional(),
  apiVersion: z.string().optional(),
  region: z.string().optional(),
  priority: z.coerce.number().default(0),
  weight: z.coerce.number().min(1).default(1),
  isActive: z.boolean().default(true),
});

export type LLMResourceForm = z.infer<typeof llmResourceSchema>;
