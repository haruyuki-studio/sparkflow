/**
 * 进程内执行 worker：认领一条待执行的 run，按用途的四段顺序逐段推进。
 *
 * 三条硬约束都落在这里：
 * - 请求线程只入队，真正的模型调用在 worker 里（AGENTS.md 硬性规则 7）；
 * - 阶段是状态源，任务状态由阶段派生（PRD MUST NOT）；
 * - 第 n 段失败则第 n+1 段不开始，已完成段保持完成态（PRD MUST 1）。
 *
 * 依赖只有 `PipelineStore` 与处理器表，两者都可替换，所以单测用内存实现就能
 * 断言「推进顺序」「失败落状态」「重启恢复」。
 */
import { failureFrom, failureRecord, runWithTimeout } from "@/lib/job-failure";
import { logger } from "@/lib/logger";
import type { TaskPurpose } from "@/modules/task/purposes";
import type { SeamVerdict } from "@/modules/validation/seam";
import { judgeRun } from "@/modules/validation/service";
import { writeArtifactFile } from "./artifact";
import {
  DEFAULT_POLL_INTERVAL_MS,
  PIPELINE_ERROR_CODES,
  STAGE_TIMEOUT_MS,
  type RunStatus,
} from "./constants";
import {
  buildStagePrompt,
  createStageHandlers,
  type PipelineState,
  type StageHandlers,
  type StageImage,
} from "./handlers";
import { outputPixelsOf } from "./paths";
import { stagePlanOf } from "./plan";
import { taskStatusForRun, truncateStageLog } from "./progress";
import { pipelineStore, type ClaimedRun, type PipelineStore } from "./store";

export interface PipelineWorkerOptions {
  store: PipelineStore;
  handlers: StageHandlers;
  now?: () => Date;
  /** 单段上游调用的上限，超时即中止并判这一段失败。 */
  stageTimeoutMs?: number;
  /** 成品图落盘，默认写 `UPLOAD_DIR/artifacts/`（单测注入内存实现）。 */
  writeArtifact?: typeof writeArtifactFile;
  /** 成品图落盘之后的判定，默认走 `src/modules/validation`（单测注入假实现）。 */
  judge?: JudgeHook;
}

/** 一次判定的输入：刚落盘的那张成品图，和它属于哪次执行。 */
export interface JudgeHookInput {
  readonly runId: string;
  readonly attempt: number;
  readonly purpose: TaskPurpose;
  readonly image: StageImage;
  /** 折边前量好的接缝落差；没有预检的用途为 null。 */
  readonly seam: SeamVerdict | null;
}

/**
 * 五项自检、接缝落差与评审的入口（`docs/prd/05-validation.md`）。
 *
 * 判定失败不改变执行结果：阶段都跑完了、图也落盘了，判定只是给面板的结论。
 */
export type JudgeHook = (input: JudgeHookInput) => Promise<unknown>;

const defaultJudge: JudgeHook = async (input) =>
  judgeRun({
    runId: input.runId,
    purpose: input.purpose,
    image: input.image,
    // 成品图已经折过首末列，落差只能用在折边前量好的那一份（MKACG-1089）。
    seam: input.seam,
  });

export interface RunOnceResult {
  /** 这一轮有没有跑过一条执行。false 表示队列空了。 */
  ran: boolean;
  runId?: string;
  status?: RunStatus;
}

export interface PipelineWorker {
  /** 认领并跑完一条执行。队列空时返回 `{ ran: false }`。 */
  runOnce(): Promise<RunOnceResult>;
  /** 进程启动时把残留的 `running` 改判为失败，返回改判条数。 */
  recover(): Promise<number>;
}

export function createPipelineWorker(options: PipelineWorkerOptions): PipelineWorker {
  const now = options.now ?? (() => new Date());
  const stageTimeoutMs = options.stageTimeoutMs ?? STAGE_TIMEOUT_MS;
  const writeArtifact = options.writeArtifact ?? writeArtifactFile;
  const judge = options.judge ?? defaultJudge;

  /** 一版成品图落盘并记账；没有图就是这一版没生成成功，不能拿旧图冒充（PRD MUST NOT）。 */
  async function saveArtifactOf(claimed: ClaimedRun, image: StageImage | undefined): Promise<void> {
    if (!image) {
      throw new Error("输出成品这一段没有拿到成品图");
    }
    // 成品目标像素按任务上的比例与输出尺寸算，只在这里算一次，落盘函数不重复推算。
    const target = outputPixelsOf(claimed.task.ratio ?? "", claimed.task.outputSize ?? "");
    const file = await writeArtifact({
      runId: claimed.runId,
      attempt: claimed.attempt,
      image,
      target,
    });
    await options.store.saveArtifact({ runId: claimed.runId, ...file });
  }

  /** 一段失败：写这一段的失败原因，再把执行与任务一起改判。 */
  async function failRun(claimed: ClaimedRun, stageKey: string, error: unknown): Promise<RunOnceResult> {
    const failure = failureFrom(error, now(), PIPELINE_ERROR_CODES.stageFailed);
    const affected = await options.store.finishStage(claimed.runId, stageKey, {
      status: "failed",
      log: null,
      error: failure,
      now: now(),
    });
    if (affected === 0) {
      logger.warn("阶段失败状态没有写进去，执行可能已不存在", {
        runId: claimed.runId,
        stage: stageKey,
      });
    }

    await options.store.finishRun(claimed.runId, { status: "failed", error: failure, now: now() });
    await options.store.setTaskStatus(claimed.taskId, taskStatusForRun("failed"));
    logger.warn("执行失败", { runId: claimed.runId, stage: stageKey, code: failure.code });
    return { ran: true, runId: claimed.runId, status: "failed" };
  }

  async function runOnce(): Promise<RunOnceResult> {
    const claimed = await options.store.claimNextRun(now());
    if (!claimed) {
      return { ran: false };
    }

    await options.store.setTaskStatus(claimed.taskId, taskStatusForRun("running"));

    const state: PipelineState = { assets: null, image: null, preFoldImage: null, seam: null };
    const plan = stagePlanOf(claimed.task.purpose);

    for (const entry of plan) {
      // 提示词在段开始时就落库：界面回显的是「这一段当时要做什么」，与下面交给上游的
      // 那一份同源（handlers.ts 的 buildStagePrompt），不在别处再拼一次（MKACG-1095）。
      await options.store.markStageRunning(claimed.runId, entry.key, {
        prompt: buildStagePrompt(claimed.task, entry),
        now: now(),
      });

      try {
        const controller = new AbortController();
        const outcome = await runWithTimeout(
          (signal) =>
            options.handlers[entry.key]({
              task: claimed.task,
              run: { id: claimed.runId, attempt: claimed.attempt },
              stage: entry,
              state,
              signal,
            }),
          stageTimeoutMs,
          controller,
        );

        if (outcome.assets) {
          state.assets = outcome.assets;
        }
        if (outcome.preFoldImage) {
          state.preFoldImage = outcome.preFoldImage;
        }
        if (outcome.seam) {
          state.seam = outcome.seam;
        }
        if (entry.key === "emit") {
          await saveArtifactOf(claimed, outcome.image);
        }
        if (outcome.image) {
          state.image = outcome.image;
        }

        const affected = await options.store.finishStage(claimed.runId, entry.key, {
          status: "done",
          log: truncateStageLog(outcome.log),
          error: null,
          now: now(),
        });
        if (affected === 0) {
          logger.warn("阶段完成状态没有写进去，执行可能已不存在", {
            runId: claimed.runId,
            stage: entry.key,
          });
        }
      } catch (error) {
        // 第 n 段失败：后面的段保持 pending，已完成的段不动（PRD MUST 1、AC-04-2）。
        return failRun(claimed, entry.key, error);
      }
    }

    // 四段跑完、成品图落盘之后再判定五项自检与评审（PRD「五项自检」段）。
    // 判定出错只记一条警告：这次执行本身是成功的，面板会把没有结论的项显示成「未判定」。
    if (state.image) {
      try {
        await judge({
          runId: claimed.runId,
          attempt: claimed.attempt,
          purpose: claimed.task.purpose as TaskPurpose,
          image: state.image,
          seam: state.seam,
        });
      } catch (error) {
        logger.warn("五项自检判定失败，这次执行仍按完成处理", {
          runId: claimed.runId,
          error,
        });
      }
    }

    await options.store.finishRun(claimed.runId, { status: "done", error: null, now: now() });
    await options.store.setTaskStatus(claimed.taskId, taskStatusForRun("done"));
    return { ran: true, runId: claimed.runId, status: "done" };
  }

  async function recover(): Promise<number> {
    const failure = failureRecord(
      PIPELINE_ERROR_CODES.interrupted,
      "服务重启，这次执行已中止，请重新执行",
      now(),
    );
    return options.store.failInterrupted(failure, now());
  }

  return { runOnce, recover };
}

/** 一进程一个循环：Next 的热重载会重复求值模块，用全局标记挡住第二个定时器。 */
const WORKER_FLAG = Symbol.for("sparkflow.pipeline.worker");

interface WorkerHandle {
  stop: () => void;
}

export interface StartPipelineWorkerOptions {
  pollIntervalMs?: number;
  store?: PipelineStore;
  handlers?: StageHandlers;
}

/**
 * 启动进程内 worker，返回停止函数。重复调用返回同一个停止函数（幂等）。
 *
 * 启动顺序：先把上次进程留下的 `running` 改判为失败，再开始轮询——
 * 否则重启后的第一条执行会永远等一个已经消失的循环。
 */
export function startPipelineWorker(options: StartPipelineWorkerOptions = {}): () => void {
  const scope = globalThis as unknown as Record<symbol, WorkerHandle | undefined>;
  const existing = scope[WORKER_FLAG];
  if (existing) {
    return existing.stop;
  }

  const intervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const worker = createPipelineWorker({
    store: options.store ?? pipelineStore,
    handlers: options.handlers ?? createStageHandlers(),
  });

  let stopped = false;
  let working = false;

  async function tick(): Promise<void> {
    if (stopped || working) {
      return;
    }
    working = true;
    try {
      // 队列里可能已经排了几条：一次轮询跑空再等下一个周期。
      while (!stopped) {
        const result = await worker.runOnce();
        if (!result.ran) {
          break;
        }
      }
    } catch (error) {
      logger.error("执行 worker 轮询失败，下个周期重试", { error });
    } finally {
      working = false;
    }
  }

  let pollTimer: ReturnType<typeof setInterval> | undefined;

  const handle: WorkerHandle = {
    stop() {
      stopped = true;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = undefined;
      }
    },
  };
  scope[WORKER_FLAG] = handle;

  void (async () => {
    try {
      const interrupted = await worker.recover();
      if (interrupted > 0) {
        logger.warn("启动时把残留的执行改判为失败", { count: interrupted });
      }
    } catch (error) {
      logger.error("执行 worker 启动清理失败", { error });
    }

    if (stopped) {
      return;
    }
    pollTimer = setInterval(() => void tick(), intervalMs);
    // 定时器不把进程钉住：Next 的 dev server 退出时 worker 跟着走。
    pollTimer.unref?.();
    await tick();
  })();

  return handle.stop;
}
