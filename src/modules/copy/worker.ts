/**
 * 进程内文案生成 worker：认领一条待生成的文案，调模型生成，四块合规才入库。
 *
 * AGENTS.md 硬性规则 7 落在这一层：请求线程只入队（`POST /api/tasks/[id]/copy-doc` 返回 202），
 * 真正调上游的是这里的循环；界面靠 `GET /api/copy-docs` 读结果。
 *
 * 生成这一步由 `generate` 注入（默认 `service.generateCopyDoc`），所以单测用内存 store
 * 加一个假 generate 就能断言「认领 → 成功删队」「失败留原因」「重启改判」。
 */
import { failureFrom, failureRecord } from "@/lib/job-failure";
import { logger } from "@/lib/logger";
import { COPY_JOB_ERROR_CODES, COPY_JOB_POLL_INTERVAL_MS } from "./constants";
import { copyJobStore, type CopyJobStore } from "./store";

export interface CopyWorkerOptions {
  store: CopyJobStore;
  /** 真跑一次生成：任务没完成或上游失败时抛错，错误原因会写到 `copy_job.error`。 */
  generate: (taskId: string) => Promise<unknown>;
  now?: () => Date;
}

export interface CopyRunOnceResult {
  /** 这一轮有没有跑过一条生成。false 表示队列空了。 */
  ran: boolean;
  taskId?: string;
  status?: "done" | "failed";
}

export interface CopyWorker {
  /** 认领并跑完一条生成。队列空时返回 `{ ran: false }`。 */
  runOnce(): Promise<CopyRunOnceResult>;
  /** 进程启动时把残留的 `running` 改判为失败，返回改判条数。 */
  recover(): Promise<number>;
}

export function createCopyWorker(options: CopyWorkerOptions): CopyWorker {
  const now = options.now ?? (() => new Date());

  async function runOnce(): Promise<CopyRunOnceResult> {
    const claimed = await options.store.claimNext();
    if (!claimed) return { ran: false };

    try {
      await options.generate(claimed.taskId);
    } catch (error) {
      const failure = failureFrom(error, now(), COPY_JOB_ERROR_CODES.failed);
      const affected = await options.store.finish(claimed.taskId, {
        status: "failed",
        error: failure,
        now: now(),
      });
      logIfRecordGone(affected, claimed.taskId);
      // 失败不影响任何别的任务，但要看得到：界面读这条原因（docs/prd/06 MUST 6）。
      logger.warn("文案生成失败，原因已记在任务上", {
        taskId: claimed.taskId,
        reason: failure.message,
      });

      return { ran: true, taskId: claimed.taskId, status: "failed" };
    }

    const affected = await options.store.finish(claimed.taskId, {
      status: "done",
      error: null,
      now: now(),
    });
    logIfRecordGone(affected, claimed.taskId);

    return { ran: true, taskId: claimed.taskId, status: "done" };
  }

  async function recover(): Promise<number> {
    return options.store.failInterrupted(
      failureRecord(
        COPY_JOB_ERROR_CODES.interrupted,
        "服务重启，这次文案生成已中断，请重新生成",
        now(),
      ),
      now(),
    );
  }

  return { runOnce, recover };
}

/**
 * `finish` 返回 0 行：这条记录已经不在了（任务被删），生成结果无处落。
 * 留一条日志，免得「跑完了界面却没有」只能靠猜。
 */
function logIfRecordGone(affected: number, taskId: string): void {
  if (affected > 0) return;
  logger.warn("文案记录已不在，这一轮生成结果无处落", { taskId });
}
/** 一进程一个循环：Next 的热重载会重复求值模块，用全局标记挡住第二个定时器。 */
const WORKER_FLAG = Symbol.for("shiguang.copy.worker");

interface WorkerHandle {
  stop: () => void;
}

export interface StartCopyWorkerOptions {
  pollIntervalMs?: number;
  store?: CopyJobStore;
  generate?: (taskId: string) => Promise<unknown>;
}

/**
 * 启动进程内文案 worker，返回停止函数。重复调用返回同一个停止函数（幂等）。
 *
 * 启动顺序：先把上次进程留下的 `running` 改判为失败，再开始轮询——
 * 否则重启后的那条生成会永远挂在「生成中」。
 */
export function startCopyWorker(options: StartCopyWorkerOptions = {}): () => void {
  const scope = globalThis as unknown as Record<symbol, WorkerHandle | undefined>;
  const existing = scope[WORKER_FLAG];
  if (existing) {
    return existing.stop;
  }

  const intervalMs = options.pollIntervalMs ?? COPY_JOB_POLL_INTERVAL_MS;
  const worker = createCopyWorker({
    store: options.store ?? copyJobStore,
    generate: options.generate ?? defaultGenerate,
  });

  let stopped = false;
  let working = false;

  async function tick(): Promise<void> {
    if (stopped || working) {
      return;
    }
    working = true;
    try {
      // 一次轮询把队列跑空再等下一个周期。
      while (!stopped) {
        const result = await worker.runOnce();
        if (!result.ran) break;
      }
    } catch (error) {
      logger.error("文案 worker 轮询失败，下个周期重试", { error });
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

  // 先改判残留的 running，再开轮询：清理失败不能让 worker 起不来。
  void (async () => {
    try {
      const interrupted = await worker.recover();
      if (interrupted > 0) {
        logger.warn("启动时把残留的文案生成改判为失败", { count: interrupted });
      }
    } catch (error) {
      logger.error("文案 worker 启动清理失败", { error });
    }

    if (stopped) return;

    pollTimer = setInterval(() => void tick(), intervalMs);
    // 定时器不把进程钉住：Next 的 dev server 退出时 worker 跟着走。
    pollTimer.unref?.();
    // 启动就先把队列跑空，不等第一个轮询周期。
    await tick();
  })();

  return handle.stop;
}

/** 默认的生成步骤：走 `service.generateCopyDoc`，那里才有网关绑定与提示词拼装。 */
async function defaultGenerate(taskId: string): Promise<unknown> {
  const { generateCopyDoc } = await import("./service");

  return generateCopyDoc(taskId);
}
