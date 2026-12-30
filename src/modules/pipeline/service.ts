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
import { buildStagePrompt } from "./handlers";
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
  updateRunJudgeErrorRecord,
  type ArtifactRecord,
  type RunRecord,
  type RunStageRecord,
} from "./repo";
import {
  composeLongImage,
  LONG_IMAGE_MAX_SOURCES,
  tooFewLongImageSources,
} from "./long-image";
import {
  fitPlanOf,
  noArtifactForPostProcess,
  postFilenameOf,
  upscalePlanOf,
  type PostSize,
} from "./post";

export interface RunView {
  id: string;
  taskId: string;
  attempt: number;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: unknown;
  /** 五项自检判定没做成时的失败记录（`{ code, message, at }`），没失败或还没判定为 null。 */
  judgeError: unknown;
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
    judgeError: record.judgeError,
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
 * 记下一次执行的判定失败原因（MKACG-1103）：校验模块判定失败时调用，
 * 失败记录 `{ code, message, at }` 挂在 run 上；判定做成后写 null 清掉旧原因。
 */
export async function setRunJudgeError(runId: string, error: unknown): Promise<number> {
  return updateRunJudgeErrorRecord(runId, error);
}

/** 一段提示词：段的名称与这一段要交给上游的原文。 */
export interface PromptStageView {
  key: string;
  name: string;
  prompt: string;
}

/** 一个任务四段提示词：来源执行可以没有（任务还没跑过）。 */
export interface TaskPromptsView {
  /** 提示词取自哪一次执行；没有执行记录时为 null。 */
  runId: string | null;
  attempt: number | null;
  /** 按用途的四段计划排列。 */
  stages: PromptStageView[];
}

/**
 * 读一个任务四段的提示词（MKACG-1095）。
 *
 * 有执行记录时回显最新一次执行（attempt 最大）在段开始时落库的那一份，不重算：
 * 重做之后参数可能变了，历史执行回显的仍是它当时的提示词（AC-F05-4）。
 * 还没有执行记录时按任务当前参数现算一份给界面看，不落库（AC-F05-5）：
 * 预览不写任何东西，用户改完参数再跑，执行里记的才是最终那一份。
 */
export async function getTaskPrompts(taskId: string): Promise<TaskPromptsView> {
  const task = await getTask(taskId);
  const plan = stagePlanOf(task.purpose);
  const [latest] = await listRunRecords(taskId);
  const stages = latest ? await listRunStageRecords(latest.id) : [];
  const prompts = new Map(stages.map((stage) => [stage.key, stage.prompt]));

  return {
    runId: latest?.id ?? null,
    attempt: latest?.attempt ?? null,
    stages: plan.map((entry) => ({
      key: entry.key,
      // 名称按计划取：`run_stage.name` 是建行时的快照，两者应当一样，以计划为准更稳。
      name: entry.name,
      // 这一段还没开始（执行刚建行、worker 未认领）时按当前参数补上，面板不留空格。
      prompt: prompts.get(entry.key) ?? buildStagePrompt(task, entry),
    })),
  };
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

/** 后处理请求：放大只要目标长边，统一尺寸只要画布像素。 */
export type PostProcessRequest =
  | { op: "upscale"; edge: number }
  | { op: "fit"; canvas: PostSize };

/** 后处理的字节、内容类型与下载文件名。 */
export interface PostProcessedBytes {
  bytes: Buffer;
  mimeType: string;
  filename: string;
}

/** 统一尺寸留白用的底色：与白底流程交付的底色一致。 */
const POST_FILL_BACKGROUND = { r: 255, g: 255, b: 255 };

/**
 * 后处理（`docs/acceptance/test-cases.md` 的 F-02）：把成品图放大或统一尺寸。
 *
 * 来源与商品长图同一处——该任务「已完成」执行的最新一张成品图。与长图一样实时算、
 * 不落库：重做之后成品图变了，后处理结果自然跟着变。
 */
export async function getPostProcessed(
  taskId: string,
  request: PostProcessRequest,
): Promise<PostProcessedBytes> {
  // 任务不存在时报 404，而不是把「没有成品图」说成 409。
  const task = await getTask(taskId);

  const records = await listDoneArtifactRecords(taskId);
  const latest = records.at(-1);
  if (!latest) {
    throw noArtifactForPostProcess();
  }

  const source = await readFile(resolveStoragePath(latest.storageKey));
  const bytes =
    request.op === "upscale"
      ? await upscaleArtifactTo(source, request.edge)
      : await fitArtifactInto(source, request.canvas);

  return { bytes, mimeType: "image/png", filename: postFilenameOf(task.title, request.op) };
}

/** 解码后的实际像素：以文件为准，不依赖库里记的宽高。 */
async function pixelsOf(source: Buffer): Promise<PostSize> {
  const { width, height } = await sharp(source).metadata();
  return { width: width ?? 0, height: height ?? 0 };
}

/** 按长边等比放大；源已经够大时原样转成 PNG，不做无意义的重新采样。 */
async function upscaleArtifactTo(source: Buffer, edge: number): Promise<Buffer> {
  const size = await pixelsOf(source);
  const plan = upscalePlanOf(size, edge);
  if (plan.width === size.width && plan.height === size.height) {
    return sharp(source).png().toBuffer();
  }

  return sharp(source)
    .resize({ width: plan.width, height: plan.height, fit: "fill", kernel: "lanczos3" })
    .png()
    .toBuffer();
}

/** 等比缩到整张装得进画布，居中贴在白底画布上，剩余区域留白。 */
async function fitArtifactInto(source: Buffer, canvas: PostSize): Promise<Buffer> {
  const plan = fitPlanOf(await pixelsOf(source), canvas);
  const fitted = await sharp(source)
    .resize({ width: plan.width, height: plan.height, fit: "fill" })
    .png()
    .toBuffer();

  return sharp({
    create: {
      width: canvas.width,
      height: canvas.height,
      channels: 3,
      background: POST_FILL_BACKGROUND,
    },
  })
    .composite([{ input: fitted, left: plan.pasteLeft, top: plan.pasteTop }])
    .png()
    .toBuffer();
}
