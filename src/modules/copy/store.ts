/**
 * 文案生成 worker 的持久化端口（照 `pipeline/store.ts` 的做法：worker 只依赖接口）。
 *
 * 这样「认领 → 生成 → 落结果」「重启改判」都能用内存实现断言，不需要真数据库；
 * 真实现 `copyJobStore` 把调用转给 `repo.ts`。
 */
import {
  claimCopyJobRecord,
  deleteCopyJobRecord,
  failCopyJobRecord,
  failInterruptedCopyJobs,
  upsertCopyJobRecord,
  type CopyJobRecord,
} from "./repo";

/** 认领到的一条生成任务：worker 只需要任务 id，其余事实由 service 自己取。 */
export interface ClaimedCopyJob {
  taskId: string;
}

export interface CopyJobStore {
  /** 入队：同一任务重复入队不排队第二条。 */
  enqueue(taskId: string, now: Date): Promise<CopyJobRecord>;
  /** 认领最早入队的一条；队列空了返回 null。 */
  claimNext(now: Date): Promise<ClaimedCopyJob | null>;
  /**
   * 一条跑完：`done` 删掉这一行（文案已入库），`failed` 留下可读原因。
   * 返回受影响行数，0 表示这条记录已经不在（任务被删），worker 据此留日志。
   */
  finish(
    taskId: string,
    input: { status: "done" | "failed"; error: unknown; now: Date },
  ): Promise<number>;
  /** 进程重启时把残留的 `running` 改判为失败。 */
  failInterrupted(error: unknown, now: Date): Promise<number>;
}

export const copyJobStore: CopyJobStore = {
  async enqueue(taskId, now) {
    return upsertCopyJobRecord(taskId, now);
  },
  async claimNext(now) {
    const claimed = await claimCopyJobRecord(now);
    return claimed ? { taskId: claimed.taskId } : null;
  },
  async finish(taskId, input) {
    return input.status === "done"
      ? deleteCopyJobRecord(taskId)
      : failCopyJobRecord(taskId, input.error, input.now);
  },
  async failInterrupted(error, now) {
    return failInterruptedCopyJobs(error, now);
  },
};
