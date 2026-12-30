/**
 * 执行 worker 的持久化端口（照 `extraction/runner` 的做法：runner 只依赖接口）。
 *
 * 这样「阶段推进」「失败落状态」「重启恢复」都能用内存实现断言，
 * 不需要真数据库；真的实现 `pipelineStore` 把调用转给 `repo.ts` 与
 * 相邻模块的 service（不直接查别人的表，AGENTS.md 硬性规则 2）。
 */
import type { TaskStatus } from "@/modules/task/schema";
import { getTask, listTaskAssets, setTaskStatus as setTaskStatusService } from "@/modules/task/service";
import {
  claimRunRecord,
  failInterruptedRecords,
  finishRunRecord,
  findPendingRunRecord,
  updateRunStageRecord,
  upsertArtifactRecord,
} from "./repo";

/** worker 跑一段时需要的任务参数：建提示词、定尺寸、取素材都用它。 */
export interface PipelineTaskSnapshot {
  id: string;
  title: string;
  purpose: string;
  ratio: string | null;
  material: string | null;
  outputSize: string | null;
  sceneStyle: string | null;
  category: string | null;
  surface: string | null;
  unifyLight: boolean;
  /** 角色 → 素材 id（`motif` / `scene` / `white`）。 */
  assetIds: Record<string, string>;
}

export interface ClaimedRun {
  runId: string;
  taskId: string;
  attempt: number;
  task: PipelineTaskSnapshot;
}

export interface ArtifactInput {
  runId: string;
  storageKey: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
}

/**
 * worker 需要的全部持久化动作。写状态的方法返回受影响行数，
 * 0 表示这条记录已经不在（任务被删、执行被新的一次取代），worker 据此留下日志。
 */
export interface PipelineStore {
  /** 认领下一条待执行：改判成 running 并按计划返回四段。没有可跑的执行返回 null。 */
  claimNextRun(now: Date): Promise<ClaimedRun | null>;
  /**
   * 一段开始跑：状态改 running、记开始时间，并把这一段交给上游的提示词一起落库。
   *
   * 提示词由 worker 在开始时算好传进来：接口与测试拿到的就是当时真正发给上游的那一份。
   */
  markStageRunning(runId: string, key: string, input: { prompt: string; now: Date }): Promise<number>;
  /** 一段结束：写状态、一行日志与失败原因。 */
  finishStage(
    runId: string,
    key: string,
    input: { status: "done" | "failed"; log: string | null; error: unknown; now: Date },
  ): Promise<number>;
  /** 一次执行结束：写终态与失败原因。 */
  finishRun(runId: string, input: { status: "done" | "failed"; error: unknown; now: Date }): Promise<number>;
  /** 由执行派生任务状态（阶段是源，任务状态跟着走）。 */
  setTaskStatus(taskId: string, status: TaskStatus): Promise<void>;
  /** 记成品图：一次执行一条。 */
  saveArtifact(input: ArtifactInput): Promise<void>;
  /** 进程重启时的清理：把残留的 running 改判为失败。 */
  failInterrupted(error: unknown, now: Date): Promise<number>;
}

export const pipelineStore: PipelineStore = {
  async claimNextRun(now) {
    const pending = await findPendingRunRecord();
    if (!pending) {
      return null;
    }
    // 只有仍是 pending 的行才改判得动：0 行说明已经被别处拿走，本次让出。
    const claimed = await claimRunRecord(pending.id, now);
    if (claimed === 0) {
      return null;
    }

    const task = await getTask(pending.taskId);
    const assetRecords = await listTaskAssets(pending.taskId);
    const assetIds: Record<string, string> = {};
    for (const record of assetRecords) {
      assetIds[record.role] = record.assetId;
    }

    return {
      runId: pending.id,
      taskId: pending.taskId,
      attempt: pending.attempt,
      task: {
        id: task.id,
        title: task.title,
        purpose: task.purpose,
        ratio: task.ratio,
        material: task.material,
        outputSize: task.outputSize,
        sceneStyle: task.sceneStyle,
        category: task.category,
        surface: task.surface,
        unifyLight: task.unifyLight ?? false,
        assetIds,
      },
    };
  },

  async markStageRunning(runId, key, input) {
    return updateRunStageRecord(runId, key, {
      status: "running",
      prompt: input.prompt,
      startedAt: input.now,
    });
  },

  async finishStage(runId, key, input) {
    return updateRunStageRecord(runId, key, {
      status: input.status,
      log: input.log,
      error: input.error,
      finishedAt: input.now,
    });
  },

  async finishRun(runId, input) {
    return finishRunRecord(runId, { status: input.status, error: input.error, now: input.now });
  },

  async setTaskStatus(taskId, status) {
    await setTaskStatusService(taskId, status);
  },

  async saveArtifact(input) {
    await upsertArtifactRecord(input);
  },

  async failInterrupted(error, now) {
    return failInterruptedRecords(error, now);
  },
};
