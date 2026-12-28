/**
 * 执行链路的入口。
 *
 * 本节点只给最小实现：开一次执行、按序建四段、列执行记录。
 * 四段具体做什么、自检五项、接缝判定、评审与重做归后续节点。
 */
import { AppError } from "@/lib/errors";
import { getTask } from "@/modules/task/service";
import { STAGE_KEY_LABELS, type StageKey } from "./constants";
import {
  createRunRecord,
  findRunRecord,
  listRunRecords,
  nextAttemptOf,
  updateRunStatusRecord,
  type RunRecord,
} from "./repo";

export interface RunView {
  id: string;
  taskId: string;
  attempt: number;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export function toRunView(record: RunRecord): RunView {
  return {
    id: record.id,
    taskId: record.taskId,
    attempt: record.attempt,
    status: record.status,
    startedAt: record.startedAt?.toISOString() ?? null,
    finishedAt: record.finishedAt?.toISOString() ?? null,
  };
}

export async function listRuns(taskId: string): Promise<RunView[]> {
  const records = await listRunRecords(taskId);
  return records.map(toRunView);
}

export async function getRun(id: string): Promise<RunView> {
  const record = await findRunRecord(id);
  if (!record) {
    throw AppError.notFound("执行记录不存在", { code: "RUN_NOT_FOUND", id });
  }
  return toRunView(record);
}

/**
 * 开一次执行：序号取该任务已有最大值 + 1，不复用失败的序号。
 *
 * 四段在这里落成 pending 行，跑起来由后续节点按 `key` 顺序推进。
 */
export async function startRun(taskId: string, stages: readonly StageKey[]): Promise<RunView> {
  await getTask(taskId);
  const attempt = await nextAttemptOf(taskId);
  return toRunView(await createRunRecord(taskId, attempt, stages));
}

export async function markRunRunning(id: string): Promise<RunView> {
  return toRunView(
    await updateRunStatusRecord(id, { status: "running", startedAt: new Date() }),
  );
}

export async function markRunFinished(
  id: string,
  status: "done" | "failed",
): Promise<RunView> {
  return toRunView(
    await updateRunStatusRecord(id, { status, finishedAt: new Date() }),
  );
}

/** 四段的名字用于界面展示，第 1 段 `read` 与第 4 段 `emit` 固定。 */
export function stageLabelOf(key: StageKey): string {
  return STAGE_KEY_LABELS[key];
}
