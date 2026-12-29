/**
 * 执行链路的入口。
 *
 * 这里只做「开一次执行」「列执行记录」，真正的推进在 `worker.ts`：
 * 请求线程入队后立刻返回，界面靠轮询 `listRuns` 读阶段进度。
 */
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { logger } from "@/lib/logger";
import { resolveStoragePath } from "@/lib/storage";
import { failureRecord } from "@/lib/job-failure";
import { getTask } from "@/modules/task/service";
import { PIPELINE_ERROR_CODES } from "./constants";
import { sortByStageOrder, stagePlanOf } from "./plan";
import { summarizeProgress, type RunProgress } from "./progress";
import {
  createRunRecord,
  failActiveRunRecords,
  findArtifactByRunRecord,
  listDoneArtifactRecords,
  listRunRecords,
  listRunStageRecords,
  nextAttemptOf,
  type ArtifactRecord,
  type RunRecord,
  type RunStageRecord,
} from "./repo";
import {
  composeLongImage,
  LONG_IMAGE_MAX_SOURCES,
  tooFewLongImageSources,
} from "./long-image";

export interface RunView {
  id: string;
  taskId: string;
  attempt: number;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: unknown;
}

export interface RunStageView {
  key: string;
  name: string;
  status: string;
  log: string | null;
  error: unknown;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ArtifactView {
  id: string;
  runId: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
  /** 鉴权读取地址，界面拿它当 `<img src>`。 */
  url: string;
}

export interface RunDetail extends RunView {
  stages: RunStageView[];
  progress: RunProgress;
  artifact: ArtifactView | null;
}

export function toRunView(record: RunRecord): RunView {
  return {
    id: record.id,
    taskId: record.taskId,
    attempt: record.attempt,
    status: record.status,
    startedAt: record.startedAt?.toISOString() ?? null,
    finishedAt: record.finishedAt?.toISOString() ?? null,
    error: record.error,
  };
}

export function toRunStageView(record: RunStageRecord): RunStageView {
  return {
    key: record.key,
    name: record.name,
    status: record.status,
    log: record.log,
    error: record.error,
    startedAt: record.startedAt?.toISOString() ?? null,
    finishedAt: record.finishedAt?.toISOString() ?? null,
  };
}

export function toArtifactView(record: ArtifactRecord): ArtifactView {
  return {
    id: record.id,
    runId: record.runId,
    mimeType: record.mimeType,
    bytes: record.bytes,
    width: record.width,
    height: record.height,
    url: `/api/files/artifacts/${record.id}`,
  };
}

async function withDetail(record: RunRecord): Promise<RunDetail> {
  const [stages, artifact] = await Promise.all([
    listRunStageRecords(record.id),
    findArtifactByRunRecord(record.id),
  ]);
  // 行序不可靠：run_stage 的行会被反复 UPDATE，查回来的顺序与建行时不同。
  const stageViews = sortByStageOrder(stages.map(toRunStageView));
  return {
    ...toRunView(record),
    stages: stageViews,
    progress: summarizeProgress(stageViews),
    artifact: artifact ? toArtifactView(artifact) : null,
  };
}

/** 执行历史，倒序（最新的在最前）。 */
export async function listRuns(taskId: string): Promise<RunDetail[]> {
  const records = await listRunRecords(taskId);
  return Promise.all(records.map(withDetail));
}


/**
 * 开一次执行。
 *
 * 阶段顺序由用途决定（`docs/prd/04-pipeline.md` 的四段池），调用方不再传阶段：
 * 同一任务两次执行不并发，上一次还在跑就先把它收掉（PRD SHOULD）。
 */
export async function startRun(taskId: string): Promise<RunDetail> {
  const task = await getTask(taskId);
  const plan = stagePlanOf(task.purpose);

  await failActiveRunRecords(
    taskId,
    failureRecord(
      PIPELINE_ERROR_CODES.superseded,
      "这次执行已被重新发起替换，请以新一次执行为准",
      new Date(),
    ),
    new Date(),
  );

  const attempt = await nextAttemptOf(taskId);
  const record = await createRunRecord(
    taskId,
    attempt,
    plan.map((entry) => entry.key),
  );
  return withDetail(record);
}

/** 商品长图的字节与内容类型。 */
export interface LongImageBytes {
  bytes: Buffer;
  mimeType: string;
}

/**
 * 合成商品长图（`docs/prd/03-tasks.md` MUST 9）。
 *
 * 来源是同一任务所有「已完成」执行的成品图，按 attempt 升序拼接；`width` 是界面缩略用的
 * `?w=`，只缩小不放大。长图实时算、不落库：重做多出一张成品图后，长图立刻跟着变，
 * 也就没有「库里存的和成品图不一致」这种要维护的状态。
 */
export async function getLongImage(taskId: string, width: number | null): Promise<LongImageBytes> {
  // 任务不存在时报 404，而不是把「没有成品图」说成 409。
  await getTask(taskId);

  const records = await listDoneArtifactRecords(taskId);
  if (records.length < 2) {
    throw tooFewLongImageSources();
  }

  const used = records.slice(0, LONG_IMAGE_MAX_SOURCES);
  if (records.length > used.length) {
    logger.info("商品长图只取前几张成品图", {
      taskId,
      kept: used.length,
      dropped: records.length - used.length,
    });
  }

  const sources = await Promise.all(
    used.map(async (record) => ({
      bytes: await readFile(resolveStoragePath(record.storageKey)),
      width: record.width,
      height: record.height,
    })),
  );
  const composed = await composeLongImage(sources);

  const bytes = width
    ? await sharp(composed.bytes)
        .resize({ width, withoutEnlargement: true })
        .png()
        .toBuffer()
    : composed.bytes;

  return { bytes, mimeType: "image/png" };
}

