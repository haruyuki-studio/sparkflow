/**
 * 配套文案的持久化（docs/prd/00-overview.md 第 7 节 `copy_doc`、`copy_job`）。
 *
 * 一个任务一份文案，`task_id` 就是主键；`product_names` 存两个备选。
 * 风险提示三节在库里是三列（`risk_main` / `risk_detail` / `risk_sku`），
 * 读出来合成一组 `riskNotes`、写下去拆回三列 —— 只在 `repo` 这一层来回换，别处只认一组。
 * `copy_job` 记「谁在等生成」：请求线程只入队，生成在 worker 里跑（AGENTS.md 硬性规则 7）。
 */
import { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import type { CopyRiskKey } from "@/modules/gateway/copy";
import { COPY_JOB_STATUSES, type CopyJobStatus } from "./constants";

export interface CopyDocRecord {
  taskId: string;
  productNames: string[];
  materialName: string;
  marketingDaily: string;
  marketingPromo: string;
  /** 风险提示三节：主图、详情图、锁定 SKU 规格图，各一句。 */
  riskNotes: Record<CopyRiskKey, string>;
}

/** 一条待在 worker 里跑的生成任务。 */
export interface CopyJobRecord {
  taskId: string;
  status: CopyJobStatus;
  /** `{ code, message, at }`：失败时的可读原因。 */
  error: unknown;
  requestedAt: Date;
  finishedAt: Date | null;
}

const COPY_DOC_SELECT = {
  taskId: true,
  productNames: true,
  materialName: true,
  marketingDaily: true,
  marketingPromo: true,
  riskMain: true,
  riskDetail: true,
  riskSku: true,
} as const;

type CopyDocRow = {
  taskId: string;
  productNames: string[];
  materialName: string;
  marketingDaily: string;
  marketingPromo: string;
  riskMain: string;
  riskDetail: string;
  riskSku: string;
};

const COPY_JOB_SELECT = {
  taskId: true,
  status: true,
  error: true,
  requestedAt: true,
  finishedAt: true,
} as const;

/** 库里三列 → 代码里的一组。 */
function toDocRecord(row: CopyDocRow): CopyDocRecord {
  return {
    taskId: row.taskId,
    productNames: row.productNames,
    materialName: row.materialName,
    marketingDaily: row.marketingDaily,
    marketingPromo: row.marketingPromo,
    riskNotes: { main: row.riskMain, detail: row.riskDetail, sku: row.riskSku },
  };
}

/** 代码里的一组 → 库里三列（写入时用，`update` 那半边从这份里逐列取）。 */
function toDocColumns(input: CopyDocRecord): CopyDocRow {
  return {
    taskId: input.taskId,
    productNames: input.productNames,
    materialName: input.materialName,
    marketingDaily: input.marketingDaily,
    marketingPromo: input.marketingPromo,
    riskMain: input.riskNotes.main,
    riskDetail: input.riskNotes.detail,
    riskSku: input.riskNotes.sku,
  };
}

/**
 * 写进 `error` 列的值。Prisma 要求「显式 JSON null」用 `Prisma.JsonNull`，
 * 不能直接传 `null` —— 与 `pipeline/repo.ts` 同一个办法。
 */
type JsonWrite = Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput;

function toJson(value: unknown): JsonWrite {
  return value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

/**
 * 库里 `status` 是普通字符串（Prisma 不映射枚举），出库这一处收窄成 `CopyJobStatus`。
 *
 * 认不出来的值一律当 `failed`：宁可让界面提示重新生成，也不要一直显示「生成中」。
 */
function toJobRecord(row: {
  taskId: string;
  status: string;
  error: unknown;
  requestedAt: Date;
  finishedAt: Date | null;
}): CopyJobRecord {
  const known = (COPY_JOB_STATUSES as readonly string[]).includes(row.status);
  return { ...row, status: known ? (row.status as CopyJobStatus) : "failed" };
}

export async function findCopyDocRecord(taskId: string): Promise<CopyDocRecord | null> {
  const row = await getDb().copyDoc.findUnique({ where: { taskId }, select: COPY_DOC_SELECT });
  return row ? toDocRecord(row) : null;
}

export async function upsertCopyDocRecord(input: CopyDocRecord): Promise<CopyDocRecord> {
  const columns = toDocColumns(input);
  const row = await getDb().copyDoc.upsert({
    where: { taskId: input.taskId },
    create: columns,
    update: {
      productNames: columns.productNames,
      materialName: columns.materialName,
      marketingDaily: columns.marketingDaily,
      marketingPromo: columns.marketingPromo,
      riskMain: columns.riskMain,
      riskDetail: columns.riskDetail,
      riskSku: columns.riskSku,
    },
    select: COPY_DOC_SELECT,
  });
  return toDocRecord(row);
}

/** 全部文案行；「只列已完成任务」由 `./service` 按任务状态筛，这里不重复一条 join。 */
export async function listCopyDocRecords(): Promise<CopyDocRecord[]> {
  const rows = await getDb().copyDoc.findMany({ select: COPY_DOC_SELECT });
  return rows.map(toDocRecord);
}

export async function findCopyJobRecord(taskId: string): Promise<CopyJobRecord | null> {
  const row = await getDb().copyJob.findUnique({ where: { taskId }, select: COPY_JOB_SELECT });
  return row ? toJobRecord(row) : null;
}

export async function listCopyJobRecords(): Promise<CopyJobRecord[]> {
  return (await getDb().copyJob.findMany({ select: COPY_JOB_SELECT })).map(toJobRecord);
}

/**
 * 入队：没有记录就建一条 pending；已有的记录只在它已经失败时才重置回 pending。
 *
 * 已经排着或正在跑的不要重排 —— 同一任务同时只会有一份文案，重排只会白调一次上游。
 */
export async function upsertCopyJobRecord(taskId: string, now: Date): Promise<CopyJobRecord> {
  // 上一次失败过才重置回 pending：一条带条件的更新就够，已排着或正在跑的记录不动。
  await getDb().copyJob.updateMany({
    where: { taskId, status: "failed" },
    data: { status: "pending", error: toJson(null), requestedAt: now, finishedAt: null },
  });

  // 没有记录就插一条：`skipDuplicates` 是 `ON CONFLICT DO NOTHING`，并发连点时
  // 后到的那个只是落空，不会撞主键（`upsert` 自己要先读后写，挡不住这种并发）。
  await getDb().copyJob.createMany({
    data: [{ taskId, status: "pending", requestedAt: now }],
    skipDuplicates: true,
  });

  // 上面两步刚保证过这条记录在；真读到空只可能是同时被删掉了。
  const record = await findCopyJobRecord(taskId);
  if (!record) throw new Error(`文案队列记录写入后读不到：${taskId}`);

  return record;
}

/** 认领最早入队的一条：只有仍是 pending 的行才改判得动，0 行说明被别处拿走。 */
export async function claimCopyJobRecord(): Promise<CopyJobRecord | null> {
  const pending = await getDb().copyJob.findFirst({
    where: { status: "pending" },
    select: COPY_JOB_SELECT,
    orderBy: { requestedAt: "asc" },
  });
  if (!pending) return null;

  const claimed = await getDb().copyJob.updateMany({
    where: { taskId: pending.taskId, status: "pending" },
    data: { status: "running" },
  });
  if (claimed.count === 0) return null;

  return { ...pending, status: "running" };
}

/** 生成成功：删掉这一行（文案已经在 `copy_doc` 里，界面靠它判断完成）。 */
export async function deleteCopyJobRecord(taskId: string): Promise<number> {
  const result = await getDb().copyJob.deleteMany({ where: { taskId } });
  return result.count;
}

/** 生成失败：留下可读原因，界面据此写清下一步（docs/prd/06 MUST 6）。 */
export async function failCopyJobRecord(
  taskId: string,
  error: unknown,
  now: Date,
): Promise<number> {
  const result = await getDb().copyJob.updateMany({
    where: { taskId },
    data: { status: "failed", error: toJson(error), finishedAt: now },
  });
  return result.count;
}

/** 进程重启时把残留的 `running` 改判为失败：内存里的循环已经没了，界面不能一直等。 */
export async function failInterruptedCopyJobs(error: unknown, now: Date): Promise<number> {
  const result = await getDb().copyJob.updateMany({
    where: { status: "running" },
    data: { status: "failed", error: toJson(error), finishedAt: now },
  });
  return result.count;
}
