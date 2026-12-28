/**
 * 一次执行的持久化（docs/prd/00-overview.md 第 7 节 `run`、`run_stage`）。
 */
import { getDb } from "@/lib/db";
import { STAGE_KEY_LABELS, type StageKey } from "./constants";

export interface RunRecord {
  id: string;
  taskId: string;
  attempt: number;
  status: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  error: unknown;
}

const RUN_SELECT = {
  id: true,
  taskId: true,
  attempt: true,
  status: true,
  startedAt: true,
  finishedAt: true,
  error: true,
} as const;

export async function listRunRecords(taskId: string): Promise<RunRecord[]> {
  return getDb().run.findMany({
    where: { taskId },
    select: RUN_SELECT,
    orderBy: { attempt: "desc" },
  });
}

export async function findRunRecord(id: string): Promise<RunRecord | null> {
  return getDb().run.findUnique({ where: { id }, select: RUN_SELECT });
}

/** 递增不复用：取当前最大值 + 1，失败或中止的序号也不再给下一次（PRD 第 7 节）。 */
export async function nextAttemptOf(taskId: string): Promise<number> {
  const latest = await getDb().run.findFirst({
    where: { taskId },
    select: { attempt: true },
    orderBy: { attempt: "desc" },
  });
  return (latest?.attempt ?? 0) + 1;
}

export async function createRunRecord(
  taskId: string,
  attempt: number,
  stages: readonly StageKey[],
): Promise<RunRecord> {
  return getDb().run.create({
    data: {
      taskId,
      attempt,
      status: "pending",
      // 四段先落成 pending 行：界面一开就知道这次要跑哪四段，跑起来只改状态。
      stages: {
        create: stages.map((key) => ({ key, name: STAGE_KEY_LABELS[key], status: "pending" })),
      },
    },
    select: RUN_SELECT,
  });
}

export async function updateRunStatusRecord(
  id: string,
  input: { status: string; startedAt?: Date | null; finishedAt?: Date | null },
): Promise<RunRecord> {
  return getDb().run.update({ where: { id }, data: input, select: RUN_SELECT });
}
