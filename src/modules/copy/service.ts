/**
 * 配套文案的业务操作。
 *
 * 本节点只给最小实现：按任务读一份、写一份。生成文案的链路归后续节点。
 */
import { getTask } from "@/modules/task/service";
import { findCopyDocRecord, upsertCopyDocRecord, type CopyDocRecord } from "./repo";
import type { SaveCopyDocInput } from "./schema";

export type CopyDocView = CopyDocRecord;

export async function getCopyDoc(taskId: string): Promise<CopyDocView | null> {
  return findCopyDocRecord(taskId);
}

export async function saveCopyDoc(
  taskId: string,
  input: SaveCopyDocInput,
): Promise<CopyDocView> {
  await getTask(taskId);

  return upsertCopyDocRecord({ taskId, ...input });
}
