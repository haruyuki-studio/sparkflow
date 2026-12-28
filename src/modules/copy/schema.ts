/**
 * 配套文案的写入参数（docs/prd/00-overview.md 第 7 节 `copy_doc`）。
 *
 * 商品名固定两个备选：界面上就是两个候选框，不是一个列表。
 */
import { z } from "zod";

export const saveCopyDocSchema = z.object({
  productNames: z.array(z.string().trim().min(1)).length(2, "商品名要两个备选"),
  materialName: z.string().trim().min(1, "请填写材质名"),
  marketingDaily: z.string().trim().min(1, "请填写日常文案"),
  marketingPromo: z.string().trim().min(1, "请填写活动文案"),
  riskNote: z.string().trim().min(1, "请填写风险提示"),
});

export type SaveCopyDocInput = z.infer<typeof saveCopyDocSchema>;
