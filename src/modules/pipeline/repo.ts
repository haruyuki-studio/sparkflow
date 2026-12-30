/**
 * 一次执行的持久化（docs/prd/00-overview.md 第 7 节 `run`、`run_stage`、`artifact`）。
 *
 * 写状态的接口一律返回受影响行数：worker 靠它确认自己没有被别处改判
 * （比如任务被删、执行已被新的一次取代），0 行要留下痕迹而不是当作成功。
 */
import { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { STAGE_KEY_LABELS, type StageKey } from "./constants";

/**
 * 写进 `Json?` 列的值。Prisma 要求「显式 JSON null」用 `Prisma.JsonNull`，
 * 不能直接传 `null`——这里统一收成一个类型，免得每个写入点各判一次。
 */
type JsonWrite = Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;

export interface RunRecord {
  id: string;
  taskId: string;
  attempt: number;
  status: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  error: unknown;
  /** 五项自检判定没做成时的失败记录；`null` 表示判定做成了或还没判定。 */
  judgeError: unknown;
}

const RUN_SELECT = {
  id: true,
  taskId: true,
  attempt: true,
  status: true,
  startedAt: true,
  finishedAt: true,
  error: true,
  judgeError: true,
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
  input: { status: string; startedAt?: Date | null; finishedAt?: Date | null; error?: unknown },
): Promise<RunRecord> {
  const { error, ...rest } = input;
  return getDb().run.update({
    where: { id },
    data: { ...rest, error: error === undefined ? undefined : toJson(error) },
    select: RUN_SELECT,
  });
}

/**
 * 写终态：只认还在跑或还在排队的执行，返回受影响行数。
 * worker 靠 0 行发现「这条执行已经被新的一次取代或任务被删」。
 */
export async function finishRunRecord(
  id: string,
  input: { status: string; error?: unknown; now: Date },
): Promise<number> {
  const result = await getDb().run.updateMany({
    where: { id, status: { in: ["pending", "running"] } },
    data: { status: input.status, error: toJson(input.error), finishedAt: input.now },
  });
  return result.count;
}

/**
 * 写这一次执行的判定失败原因（MKACG-1103）：执行本身仍按 done 落盘，
 * 判定失败只挂在 `judge_error` 上，界面拿它解释「为什么五项都未判定」。
 * 判定做成了就写 null 把旧原因清掉。
 */
export async function updateRunJudgeErrorRecord(id: string, error: unknown): Promise<number> {
  const result = await getDb().run.updateMany({
    where: { id },
    data: { judgeError: toJson(error) },
  });
  return result.count;
}

/** 认领下一条待执行的 run。用户多开时的先后不构成契约，这里不额外排序。 */
export async function findPendingRunRecord(): Promise<RunRecord | null> {
  return getDb().run.findFirst({
    where: { status: "pending" },
    select: RUN_SELECT,
  });
}

/**
 * 认领并改判：只有仍是 `pending` 的那一行会被改成 `running`，
 * 返回 0 行说明已经被别的循环拿走，本次跳过而不是重复执行。
 */
export async function claimRunRecord(id: string, now: Date): Promise<number> {
  const result = await getDb().run.updateMany({
    where: { id, status: "pending" },
    data: { status: "running", startedAt: now },
  });
  return result.count;
}


export async function failActiveRunRecords(
  taskId: string,
  error: unknown,
  now: Date,
): Promise<number> {
  const result = await getDb().run.updateMany({
    where: { taskId, status: { in: ["pending", "running"] } },
    data: { status: "failed", error: toJson(error), finishedAt: now },
  });
  return result.count;
}

/**
 * 进程重启时把残留的 `running` 改判为失败：内存里的循环已经没了，
 * 继续挂在 running 会让界面永远等下去。
 */
export async function failInterruptedRecords(error: unknown, now: Date): Promise<number> {
  const db = getDb();
  await db.runStage.updateMany({
    where: { status: "running" },
    data: { status: "failed", error: toJson(error), finishedAt: now },
  });
  const result = await db.run.updateMany({
    where: { status: "running" },
    data: { status: "failed", error: toJson(error), finishedAt: now },
  });
  return result.count;
}

export interface RunStageRecord {
  id: string;
  runId: string;
  key: string;
  name: string;
  status: string;
  log: string | null;
  /** 段开始时写进来的那一份提示词；`null` 表示这一段还没开始。 */
  prompt: string | null;
  error: unknown;
  startedAt: Date | null;
  finishedAt: Date | null;
}

const RUN_STAGE_SELECT = {
  id: true,
  runId: true,
  key: true,
  name: true,
  status: true,
  log: true,
  prompt: true,
  error: true,
  startedAt: true,
  finishedAt: true,
} as const;

export async function listRunStageRecords(runId: string): Promise<RunStageRecord[]> {
  return getDb().runStage.findMany({ where: { runId }, select: RUN_STAGE_SELECT });
}

/** 改一段的状态与日志，返回受影响行数（0 = 这条阶段已经不在，或执行被删）。 */
export async function updateRunStageRecord(
  runId: string,
  key: string,
  input: {
    status?: string;
    log?: string | null;
    /** 只在段开始时写一次。 */
    prompt?: string | null;
    error?: unknown;
    startedAt?: Date | null;
    finishedAt?: Date | null;
  },
): Promise<number> {
  const result = await getDb().runStage.updateMany({
    where: { runId, key },
    data: { ...input, error: input.error === undefined ? undefined : toJson(input.error) },
  });
  return result.count;
}

export interface ArtifactRecord {
  id: string;
  runId: string;
  storageKey: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
}

const ARTIFACT_SELECT = {
  id: true,
  runId: true,
  storageKey: true,
  mimeType: true,
  bytes: true,
  width: true,
  height: true,
} as const;

export async function upsertArtifactRecord(input: {
  runId: string;
  storageKey: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
}): Promise<ArtifactRecord> {
  return getDb().artifact.upsert({
    where: { runId: input.runId },
    create: input,
    update: input,
    select: ARTIFACT_SELECT,
  });
}

export async function findArtifactByRunRecord(runId: string): Promise<ArtifactRecord | null> {
  return getDb().artifact.findUnique({ where: { runId }, select: ARTIFACT_SELECT });
}

export async function findArtifactRecord(id: string): Promise<ArtifactRecord | null> {
  return getDb().artifact.findUnique({ where: { id }, select: ARTIFACT_SELECT });
}

/**
 * 同一任务所有「已完成」执行留下的成品图，按 attempt 升序。
 *
 * 商品长图按这个顺序竖向拼接：attempt 就是用户看到的第几次生成，与界面上的执行历史一致。
 * 只认 `status = "done"`——失败或进行中的执行没有成品图，不该混进长图。
 */
export async function listDoneArtifactRecords(taskId: string): Promise<ArtifactRecord[]> {
  return getDb().artifact.findMany({
    where: { run: { taskId, status: "done" } },
    select: ARTIFACT_SELECT,
    orderBy: { run: { attempt: "asc" } },
  });
}

/** Prisma 的 Json 列不接受 undefined 与自定义 Error 实例，统一收成可读对象再写。 */
function toJson(value: unknown): JsonWrite {
  if (value === null || value === undefined) {
    return Prisma.JsonNull;
  }
  if (typeof value === "object") {
    return value as unknown as Prisma.InputJsonValue;
  }
  return { message: String(value) };
}
