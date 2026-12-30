/**
 * 校验与评审的读写（docs/prd/05-validation.md）。
 *
 * 三件事在这里：
 * 1. 一次执行落盘之后判定五项自检与接缝落差 —— 自检与评审是两次独立调用、两张表分开记，
 *    评审模式关掉只跳过第二次（PRD MUST 7、MUST NOT 2、3）；
 * 2. 读最近一次执行的结论，给任务详情与向导第 4 步用；
 * 3. 「仍然通过」与「按建议重做」两个动作。
 *
 * 没有视觉网关时不写 `check_result`：面板按「未判定」显示，绝不伪造通过（AC-05-8）。
 */
import { AppError } from "@/lib/errors";
import { failureFrom } from "@/lib/job-failure";
import { logger } from "@/lib/logger";
import { listAgentBindingViews } from "@/modules/agent-binding/service";
import { generateCopyDocIfEnabled } from "@/modules/copy/service";
import { compressForVision } from "@/modules/gateway/compress";
import { createVisionClient } from "@/modules/gateway/service";
import type { VisionAnalyzer } from "@/modules/gateway/vision";
import {
  listRuns,
  setRunJudgeError,
  startRun,
  type RunDetail,
} from "@/modules/pipeline/service";
import { readSettingValues } from "@/modules/setting/service";
import { getTask, setTaskStatus } from "@/modules/task/service";
import type { TaskPurpose, TaskStatus } from "@/modules/task/schema";
import {
  buildManualApproveBody,
  buildReworkBody,
  buildReviewPrompt,
  buildSelfCheckPrompt,
  checkItemsOf,
  judgeFailureTextOf,
  judgedItemsOf,
  parseReviews,
  parseSelfCheck,
  reworkMessageOf,
  sortReviewsForDisplay,
  summarizeChecks,
  type CheckOutcome,
  type CheckSummary,
} from "./checks";
import {
  CHECK_ITEM_COUNT,
  JUDGE_FAILURE_CODE,
  REVIEW_MODE_SETTING_KEY,
  type ReviewSeverity,
} from "./constants";
import { decodePixelGrid } from "./image";
import {
  findSeamResult,
  insertReview,
  listCheckResults,
  listReviews,
  saveCheckResults,
  saveSeamResult,
  type SeamResultRecord,
} from "./repo";
import type { SeamVerdict } from "./seam";
import { describeSeam, measureSeam } from "./seam";
import type { ReworkInput } from "./schema";

/** 视觉评审 Agent 的角色名（`src/modules/agent-binding/constants.ts`）。 */
const VISION_REVIEWER_ROLE = "vision_reviewer";

export interface JudgeImage {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
}

export interface JudgeRequest {
  readonly runId: string;
  readonly purpose: TaskPurpose;
  readonly image: JudgeImage;
  /**
   * 已经量过的接缝落差：四方连续在折边**之前**量好交进来（`handlers.ts` 的 `seamcheck`）。
   * 不传就按 `image` 现算 —— 但那张图已经折过首末列，落差恒为 0，只有预检没跑过时才走这条路。
   */
  readonly seam?: SeamVerdict | null;
}

export interface JudgeDeps {
  /** 判定用的视觉能力：单测与集成测试传入假实现，不传就按网关配置造一个。 */
  readonly analyzer?: VisionAnalyzer | null;
  /** 评审模式开关的取值来源，默认读设置页。 */
  readonly reviewMode?: boolean;
}

export interface JudgeReport {
  readonly checks: number;
  readonly reviews: number;
  readonly seam: boolean;
}

/**
 * 一次执行落盘之后的判定（PRD「五项自检」段、MUST 4）。
 *
 * 顺序固定：先算接缝落差（与评审开关无关），再判五项自检，最后按开关决定要不要评审。
 * 接缝落差算不出来就整体失败，让调用方知道判定没做成，而不是留个空结论。
 */
export async function judgeRun(request: JudgeRequest, deps: JudgeDeps = {}): Promise<JudgeReport> {
  try {
    const report = await judgeOnce(request, deps);
    // 判定做成了就把上一次留下的失败原因清掉（同一个执行被重新判定时不留旧原因）。
    await setRunJudgeError(request.runId, null);
    return report;
  } catch (error) {
    // 判定失败必须看得见（MKACG-1103）：原因写进这次执行的 `judge_error`，再照旧抛给调用方。
    const failure = failureFrom(error, new Date(), JUDGE_FAILURE_CODE);
    try {
      await setRunJudgeError(request.runId, failure);
    } catch (recordError) {
      logger.warn("判定失败原因没有写进去", { runId: request.runId, error: recordError });
    }
    throw error;
  }
}

async function judgeOnce(request: JudgeRequest, deps: JudgeDeps): Promise<JudgeReport> {
  const seam = await judgeSeamOf(request);

  const analyzer =
    deps.analyzer === undefined ? await createVisionClient() : deps.analyzer;

  if (!analyzer) {
    logger.warn("没有可用的视觉理解网关，这次执行的自检记为未判定", { runId: request.runId });
    return { checks: 0, reviews: 0, seam: seam !== null };
  }

  // 自检与评审两次调用都送压缩后的 JPEG（长边 ≤1536，MKACG-1103）；
  // 接缝落差仍在 `judgeSeamOf` 里用原始字节量。
  const image = await compressForVision(Buffer.from(request.image.bytes));
  const outcomes = await judgeChecksOf(request, seam, analyzer, image);
  await saveCheckResults(request.runId, outcomes);

  const reviews = await judgeReviewsOf(request, analyzer, image, deps);
  return { checks: outcomes.length, reviews, seam: seam !== null };
}

/**
 * 量一张图的接缝落差：解码 → 公式，不落库。
 *
 * 判定与落盘前预检共用这一个入口，于是「折边前量的那个数」和「落库的那个数」是同一套算法。
 */
export async function measureSeamOf(bytes: Uint8Array): Promise<SeamVerdict> {
  return measureSeam(await decodePixelGrid(bytes));
}

/** 接缝落差：只有四方连续算并落库（PRD MUST 4；贴图合成的接缝预检在 `handlers.ts`）。 */
async function judgeSeamOf(request: JudgeRequest): Promise<SeamVerdict | null> {
  if (request.purpose !== "seamless") return null;

  // 处理器在折边前量过就沿用那一份：成品图已经折过，再算一次只会得到 0（MKACG-1089）。
  const verdict = request.seam ?? (await measureSeamOf(request.image.bytes));
  await saveSeamResult(request.runId, verdict);
  return verdict;
}

/**
 * 五项自检：需要看图判定的项交给视觉能力，接缝相关的两项直接引用本次算出的接缝落差，
 * 不重复判定（PRD「五项自检」段）。
 */
async function judgeChecksOf(
  request: JudgeRequest,
  seam: SeamVerdict | null,
  analyzer: VisionAnalyzer,
  image: string,
): Promise<CheckOutcome[]> {
  const items = judgedItemsOf(request.purpose);
  const judged =
    items.length > 0
      ? parseSelfCheck(
          await analyzer.analyzeImage({ image, prompt: buildSelfCheckPrompt(items) }),
          items,
        )
      : [];

  const byKey = new Map(judged.map((outcome) => [outcome.key, outcome]));
  const outcomes: CheckOutcome[] = [];

  for (const item of checkItemsOf(request.purpose)) {
    if (item.fromSeam) {
      if (!seam) continue;
      outcomes.push({
        key: item.key,
        name: item.name,
        label: item.label,
        passed: seam.passed,
        reason: seam.reason,
      });
      continue;
    }
    const outcome = byKey.get(item.key);
    if (outcome) outcomes.push(outcome);
  }

  logger.info("五项自检判定完成", {
    runId: request.runId,
    judged: outcomes.length,
    failed: outcomes.filter((outcome) => !outcome.passed).length,
  });

  return outcomes;
}

/** 评审：评审模式关着就一次也不调网关（PRD MUST 7、AC-05-6）。 */
async function judgeReviewsOf(
  request: JudgeRequest,
  analyzer: VisionAnalyzer,
  image: string,
  deps: JudgeDeps,
): Promise<number> {
  const reviewMode = deps.reviewMode ?? (await readReviewMode());
  if (!reviewMode) return 0;

  const prompt = buildReviewPrompt(await visionPromptOf());
  const drafts = parseReviews(await analyzer.analyzeImage({ image, prompt }));

  for (const draft of drafts) {
    await insertReview(request.runId, {
      mode: "auto",
      severity: draft.severity,
      direction: draft.direction,
      body: draft.body,
    });
  }

  return drafts.length;
}

async function readReviewMode(): Promise<boolean> {
  const values = await readSettingValues();
  return values[REVIEW_MODE_SETTING_KEY] !== false;
}

/** 视觉评审 Agent 的提示词：绑定时用绑定值，没绑过用角色缺省值。 */
async function visionPromptOf(): Promise<string> {
  const views = await listAgentBindingViews();
  const view = views.find((entry) => entry.role === VISION_REVIEWER_ROLE);
  return view?.prompt ?? "";
}

export interface ValidationCheckView {
  readonly key: string;
  readonly name: string;
  /** 「什么样算通过」的说明（PRD MUST 3）。 */
  readonly label: string;
  /** null 表示这次执行还没有判定结果，界面显示「未判定」（AC-05-8）。 */
  readonly passed: boolean | null;
  readonly reason: string | null;
}

export interface ValidationSeamView {
  readonly ratio: number;
  readonly threshold: number;
  readonly passed: boolean;
  readonly reason: string | null;
  /** 「原始输出接缝落差 x.xx · 阈值 1.3 · 通过 / 未通过」。 */
  readonly display: string;
}

export interface ValidationReviewView {
  readonly id: string;
  readonly mode: string;
  readonly severity: ReviewSeverity | string;
  readonly direction: string | null;
  readonly body: string;
  readonly createdAt: string;
}

export interface ValidationView {
  readonly taskId: string;
  readonly purpose: TaskPurpose;
  readonly status: TaskStatus;
  readonly run: { id: string; attempt: number; status: string } | null;
  readonly checks: ValidationCheckView[];
  readonly seam: ValidationSeamView | null;
  readonly reviews: ValidationReviewView[];
  readonly summary: CheckSummary;
  /** 重做后五项全通过时的说明文案，其余情况为 null。 */
  readonly message: string | null;
  /** 五项全通过：只有这时才允许「通过并完成」（PRD MUST 1）。 */
  readonly allPassed: boolean;
  /** 有未通过或未判定项：面板要同时给「按建议重做」与「仍然通过」（AC-05-2）。 */
  readonly needsDecision: boolean;
  /**
   * 最近一次执行的五项自检判定失败原因（如「自检判定失败：调用图片理解网关失败：请求超时（120 秒内没有响应）」）；
   * 判定做成了或没有视觉网关（记为未判定）时为 null（MKACG-1103）。
   */
  readonly judgeFailure: string | null;
}

/** 最近一次执行的五项自检、接缝落差与评审意见（`GET /api/tasks/[id]/validation`）。 */
export async function getValidation(taskId: string): Promise<ValidationView> {
  const task = await getTask(taskId);
  const runs = await listRuns(taskId);
  const latest = runs[0] ?? null;
  const purpose = task.purpose as TaskPurpose;

  const outcomes: CheckOutcome[] = [];
  let seam: ValidationSeamView | null = null;
  let reviews: ValidationReviewView[] = [];

  if (latest) {
    const [records, seamRecord, reviewRecords] = await Promise.all([
      listCheckResults(latest.id),
      findSeamResult(latest.id),
      listReviews(latest.id),
    ]);
    outcomes.push(...outcomesOf(purpose, records));
    if (seamRecord) seam = toSeamView(seamRecord);
    reviews = sortReviewsForDisplay(
      reviewRecords.map((record) => ({
        id: record.id,
        mode: record.mode,
        severity: record.severity,
        direction: record.direction,
        body: record.body,
        createdAt: record.createdAt.toISOString(),
      })),
    );
  }

  const summary = summarizeChecks(outcomes, CHECK_ITEM_COUNT);
  const byKey = new Map(outcomes.map((outcome) => [outcome.key, outcome]));

  return {
    taskId: task.id,
    purpose,
    status: task.status as TaskStatus,
    run: latest ? { id: latest.id, attempt: latest.attempt, status: latest.status } : null,
    checks: checkItemsOf(purpose).map((item) => {
      const outcome = byKey.get(item.key);
      return {
        key: item.key,
        name: item.name,
        label: item.label,
        passed: outcome ? outcome.passed : null,
        reason: outcome?.reason ?? null,
      };
    }),
    seam,
    reviews,
    summary,
    message: latest ? reworkMessageOf(latest.attempt, summary) : null,
    allPassed: summary.allPassed,
    needsDecision: !summary.allPassed,
    judgeFailure: latest ? judgeFailureTextOf(latest.judgeError) : null,
  };
}

/**
 * 库里的自检记录转成判定结果：项名以 `CHECK_ITEMS` 为准（`check_result` 只存 key 与说明），
 * 这样改文案不会让历史记录的项名跟着变。
 */
function outcomesOf(
  purpose: TaskPurpose,
  records: readonly { key: string; label: string; passed: boolean; reason: string | null }[],
): CheckOutcome[] {
  const byKey = new Map(records.map((record) => [record.key, record]));
  const outcomes: CheckOutcome[] = [];

  for (const item of checkItemsOf(purpose)) {
    const record = byKey.get(item.key);
    if (!record) continue;
    outcomes.push({
      key: item.key,
      name: item.name,
      label: record.label,
      passed: record.passed,
      reason: record.reason,
    });
  }

  return outcomes;
}

function toSeamView(record: SeamResultRecord): ValidationSeamView {
  return {
    ratio: record.ratio,
    threshold: record.threshold,
    passed: record.passed,
    reason: record.reason,
    display: describeSeam(record),
  };
}

export interface ApproveResult {
  readonly taskId: string;
  readonly status: TaskStatus;
  /** 这次点「仍然通过」写下的那条人工结论（五项全通过时为 null，没有可覆盖的结论）。 */
  readonly reviewId: string | null;
  readonly summary: CheckSummary;
}

/**
 * 仍然通过（`POST /api/tasks/[id]/approve`）：任务变 `done`，同时留一条人工结论（PRD MUST 2）。
 *
 * 五项全通过时不写人工行 —— 那时用户点的是普通的「通过并完成」，没有覆盖任何结论。
 * 界面不能替用户改自检结论，所以这里一个字都不碰 `check_result`（PRD MUST NOT 1）。
 */
export async function approveTask(taskId: string, note = ""): Promise<ApproveResult> {
  const task = await getTask(taskId);
  const purpose = task.purpose as TaskPurpose;

  if (task.status === "done") {
    throw new AppError("CONFLICT", "这个任务已经通过并完成，不用再通过一次");
  }

  const runs = await listRuns(taskId);
  const latest = runs[0];

  if (!latest) {
    throw new AppError("CONFLICT", "这个任务还没有执行结果，没有可校验的内容");
  }

  const outcomes = outcomesOf(purpose, await listCheckResults(latest.id));
  const summary = summarizeChecks(outcomes, CHECK_ITEM_COUNT);

  await setTaskStatus(taskId, "done");

  // 任务完成后配套文案自动生成（docs/prd/06-copy.md 的开关）：两支都要走到，
  // 所以放在这里而不是某个 return 之前。开关关着或入队失败都不影响「通过」本身。
  await generateCopyDocIfEnabled(taskId);

  if (summary.allPassed) {
    return { taskId, status: "done", reviewId: null, summary };
  }

  await insertReview(latest.id, {
    mode: "manual",
    severity: "pass",
    direction: null,
    body: buildManualApproveBody(outcomes, CHECK_ITEM_COUNT, note),
  });

  const reviews = await listReviews(latest.id);
  logger.info("用户仍然通过", { taskId, runId: latest.id, failed: summary.failed });

  return {
    taskId,
    status: "done",
    reviewId: reviews[reviews.length - 1]?.id ?? null,
    summary,
  };
}

export interface ReworkResult {
  readonly run: RunDetail;
  /** 旧执行上记下「按建议重做」的那条人工行的 id。 */
  readonly requestReviewId: string | null;
}

/**
 * 按建议重做（`POST /api/tasks/[id]/runs` 带 `directions[]`）：新建一次执行，旧记录全留着。
 *
 * 用户选的方向与补充说明记在**旧执行**上 —— 重做这个动作发生在旧结论那一步，
 * 记在那儿才能看出「为什么重做」。任务参数一个都不改（PRD「重做」段、MUST 6）。
 */
export async function reworkTask(taskId: string, input: ReworkInput): Promise<ReworkResult> {
  const task = await getTask(taskId);
  if (task.status === "running") {
    throw new AppError("CONFLICT", "这个任务正在执行，等这一轮结束再重做");
  }

  const latest = (await listRuns(taskId))[0] ?? null;
  let requestReviewId: string | null = null;

  if (latest) {
    await insertReview(latest.id, {
      mode: "manual",
      severity: "suggest",
      direction: input.directions.length > 0 ? input.directions.join("、") : null,
      body: buildReworkBody(input.directions, input.note),
    });
    const reviews = await listReviews(latest.id);
    requestReviewId = reviews[reviews.length - 1]?.id ?? null;
  }

  const run = await startRun(taskId);
  logger.info("按建议重做", { taskId, runId: run.id, directions: input.directions });

  return { run, requestReviewId };
}
