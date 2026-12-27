import { z } from 'zod';

const userStatusSchema = z.union([
  z.literal('active'),
  z.literal('inactive'),
  z.literal('invited'),
  z.literal('suspended'),
]);
export type UserStatus = z.infer<typeof userStatusSchema>;

export const userSchema = z.object({
  id: z.union([z.string(), z.number()]),
  username: z.string(),
  email: z.string(),
  status: userStatusSchema,
  role: z.string(), // builtin slug 캐시(대문자 USER/MANAGER/SYSADMIN). 권한 원천은 roleId(ADR-0037).
  roleId: z.string().nullish(),
  tenantId: z.string().nullish(),
  createdAt: z.coerce.date().optional(),
});
export type User = z.infer<typeof userSchema>;
