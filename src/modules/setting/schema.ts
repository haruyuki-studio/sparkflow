/**
 * 设置写入参数的校验（docs/prd/07-settings.md「数据与接口」PATCH /api/settings）。
 *
 * 只做形状校验：键必须是登记表里的键、值类型必须与登记表一致，这两条在 service 里判，
 * 因为要拿登记表对照。
 */
import { z } from "zod";

export const patchSettingsSchema = z.record(
  z.string(),
  z.union([z.boolean(), z.string().max(64, "取值过长")]),
);

export type PatchSettingsInput = z.infer<typeof patchSettingsSchema>;
