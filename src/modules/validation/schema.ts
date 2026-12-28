/**
 * 校验与评审的写入参数（docs/prd/05-validation.md「数据与接口」）。
 *
 * 只有「按建议重做」与「仍然通过」带请求体，形状都在这里定，路由不解析字段含义。
 */
import { z } from "zod";
import { REVIEW_DIRECTIONS } from "./constants";

/**
 * 按建议重做：`directions[]` 是用户点选的建议方向（MAY 部分采纳，所以是数组），
 * `note` 是「其他调整意见」里的自由文字。两者都可空 —— 直接从任务详情点重做时什么也不带。
 */
export const reworkInputSchema = z.object({
  directions: z
    .array(z.enum(REVIEW_DIRECTIONS))
    .max(REVIEW_DIRECTIONS.length)
    .optional()
    .default([]),
  note: z.string().trim().max(500).optional().default(""),
});

export type ReworkInput = z.infer<typeof reworkInputSchema>;

/** 仍然通过：给一句补充说明用，可为空。 */
export const approveInputSchema = z.object({
  note: z.string().trim().max(500).optional().default(""),
});

export type ApproveInput = z.infer<typeof approveInputSchema>;
