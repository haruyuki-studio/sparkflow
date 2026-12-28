/**
 * 配套文案的持久化（docs/prd/00-overview.md 第 7 节 `copy_doc`）。
 *
 * 一个任务一份文案，`task_id` 就是主键；`product_names` 存两个备选。
 */
import { getDb } from "@/lib/db";

export interface CopyDocRecord {
  taskId: string;
  productNames: string[];
  materialName: string;
  marketingDaily: string;
  marketingPromo: string;
  riskNote: string;
}

const COPY_DOC_SELECT = {
  taskId: true,
  productNames: true,
  materialName: true,
  marketingDaily: true,
  marketingPromo: true,
  riskNote: true,
} as const;

export async function findCopyDocRecord(taskId: string): Promise<CopyDocRecord | null> {
  return getDb().copyDoc.findUnique({ where: { taskId }, select: COPY_DOC_SELECT });
}

export async function upsertCopyDocRecord(input: CopyDocRecord): Promise<CopyDocRecord> {
  return getDb().copyDoc.upsert({
    where: { taskId: input.taskId },
    create: input,
    update: {
      productNames: input.productNames,
      materialName: input.materialName,
      marketingDaily: input.marketingDaily,
      marketingPromo: input.marketingPromo,
      riskNote: input.riskNote,
    },
    select: COPY_DOC_SELECT,
  });
}
