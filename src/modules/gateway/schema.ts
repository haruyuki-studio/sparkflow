/**
 * 网关写入参数的校验（docs/prd/00-overview.md 第 7 节 `gateway`）。
 *
 * 接口形状不由用户选：角色决定协议（第 4 节），所以只接受 baseUrl / 密钥 / 模型名。
 */
import { z } from "zod";

/** 去掉首尾空白与末尾斜杠，避免拼出 `//chat/completions` 这种路径。 */
export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

const baseUrlField = z
  .string()
  .transform(normalizeBaseUrl)
  .refine((value) => value.length > 0, "Base URL 不能为空")
  .refine(
    (value) => /^https?:\/\//i.test(value),
    "Base URL 必须以 http:// 或 https:// 开头",
  );

export const saveGatewaySchema = z.object({
  name: z.string().trim().min(1, "网关名称不能为空").max(64, "网关名称过长"),
  baseUrl: baseUrlField,
  /** 编辑时留空表示保留原密钥；新建时必填（由服务层判定）。 */
  apiKey: z.string().trim().min(1, "API Key 不能为空").optional(),
  /** 视觉理解（`magpie-vision`）这类协议不需要模型名，允许空。 */
  modelId: z
    .string()
    .trim()
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional(),
});

export type SaveGatewayInput = z.infer<typeof saveGatewaySchema>;
