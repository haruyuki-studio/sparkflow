/**
 * 任务的业务操作。
 *
 * 本节点只给最小实现：建任务、列任务、把素材挂到任务的某个角色上。
 * 参数固化发生在创建时（docs/prd/03-tasks.md AC-03-4），所以创建之后没有改参数的入口。
 */
import { AppError } from "@/lib/errors";
import {
  createTaskRecord,
  deleteTaskRecord,
  findTaskRecord,
  listTaskAssetRecords,
  listTaskRecords,
  upsertTaskAssetRecord,
  updateTaskStatusRecord,
  type TaskAssetRecord,
  type TaskRecord,
} from "./repo";
import { TASK_PURPOSE_LABELS, type CreateTaskInput, type TaskPurpose, type TaskStatus } from "./schema";

export interface TaskView extends Omit<TaskRecord, "createdAt" | "updatedAt"> {
  purposeLabel: string;
  createdAt: string;
  updatedAt: string;
}

export function toTaskView(record: TaskRecord): TaskView {
  return {
    ...record,
    purposeLabel: TASK_PURPOSE_LABELS[record.purpose as TaskPurpose] ?? record.purpose,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export async function listTasks(status?: string): Promise<TaskView[]> {
  const records = await listTaskRecords(status);
  return records.map(toTaskView);
}

export async function getTask(id: string): Promise<TaskView> {
  const record = await findTaskRecord(id);
  if (!record) {
    throw AppError.notFound("任务不存在", { code: "TASK_NOT_FOUND", id });
  }
  return toTaskView(record);
}

export async function createTask(input: CreateTaskInput): Promise<TaskView> {
  return toTaskView(await createTaskRecord(input));
}

/**
 * 改任务状态。任务状态由执行派生（docs/prd/00-overview.md 第 7 节、PRD MUST NOT），
 * 所以唯一的调用方是执行 worker：阶段出结果它跟着变，界面不直接写这个字段。
 */
export async function setTaskStatus(id: string, status: TaskStatus): Promise<TaskView> {
  return toTaskView(await updateTaskStatusRecord(id, status));
}

export async function removeTask(id: string): Promise<void> {
  await getTask(id);
  await deleteTaskRecord(id);
}

/** 挂素材。TODO(MKACG-1069)：`role` 必须与素材类型一致（`motif` / `scene` / `white`），骨架期没有调用方，先不校验。 */
export async function attachTaskAsset(
  taskId: string,
  role: string,
  assetId: string,
): Promise<TaskAssetRecord[]> {
  await getTask(taskId);
  await upsertTaskAssetRecord({ taskId, role, assetId });
  return listTaskAssetRecords(taskId);
}

export async function listTaskAssets(taskId: string): Promise<TaskAssetRecord[]> {
  return listTaskAssetRecords(taskId);
}
