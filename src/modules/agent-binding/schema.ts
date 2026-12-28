/**
 * Agent 绑定写入参数的校验（docs/prd/00-overview.md 第 7 节 `agent_binding`）。
 *
 * `gatewayId` 可以为 null（解绑），但不接受空字符串：空串会让外键指向不存在的行。
 */
import { z } from "zod";

export const saveAgentBindingSchema = z.object({
  gatewayId: z
    .string()
    .trim()
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional(),
  prompt: z.string().max(4000, "提示词过长").optional(),
});

export type SaveAgentBindingInput = z.infer<typeof saveAgentBindingSchema>;
