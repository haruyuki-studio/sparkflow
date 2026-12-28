import { describe, expect, it } from "vitest";
import { StageError } from "@/lib/job-failure";
import { COPY_JOB_ERROR_CODES } from "./constants";
import type { CopyJobRecord } from "./repo";
import type { ClaimedCopyJob, CopyJobStore } from "./store";
import { createCopyWorker } from "./worker";

/**
 * 文案生成 worker 的推进顺序与失败处置（docs/prd/06 MUST 6；AGENTS.md 硬性规则 7）。
 *
 * 用内存 store 加一个假 generate：断言的是「认领 → 跑完 → 落结果」「失败留可读原因」
 * 「重启改判」，不碰数据库也不调上游。
 */
interface MemoryStore extends CopyJobStore {
  jobs: Map<string, CopyJobRecord>;
  /** 每次 finish 的入参，用来断言终态与原因。 */
  finishes: Array<{ taskId: string; status: "done" | "failed"; error: unknown }>;
}

const NOW = new Date("2026-01-01T00:00:00Z");

function memoryStore(initial: CopyJobRecord[] = []): MemoryStore {
  const jobs = new Map(initial.map((job) => [job.taskId, job]));
  const finishes: MemoryStore["finishes"] = [];

  return {
    jobs,
    finishes,
    async enqueue(taskId) {
      const existing = jobs.get(taskId);
      if (existing && existing.status !== "failed") return existing;
      const job: CopyJobRecord = {
        taskId,
        status: "pending",
        error: null,
        requestedAt: NOW,
        finishedAt: null,
      };
      jobs.set(taskId, job);
      return job;
    },
    async claimNext(): Promise<ClaimedCopyJob | null> {
      const pending = [...jobs.values()].find((job) => job.status === "pending");
      if (!pending) return null;
      jobs.set(pending.taskId, { ...pending, status: "running" });
      return { taskId: pending.taskId };
    },
    async finish(taskId, input) {
      finishes.push({ taskId, status: input.status, error: input.error });
      if (input.status === "done") {
        jobs.delete(taskId);
        return 1;
      }
      const current = jobs.get(taskId);
      if (!current) return 0;
      jobs.set(taskId, { ...current, status: "failed", error: input.error, finishedAt: input.now });
      return 1;
    },
    async failInterrupted(error) {
      let affected = 0;
      for (const [taskId, job] of jobs) {
        if (job.status !== "running") continue;
        jobs.set(taskId, { ...job, status: "failed", error });
        affected += 1;
      }
      return affected;
    },
  };
}

function pendingJob(taskId: string): CopyJobRecord {
  return { taskId, status: "pending", error: null, requestedAt: NOW, finishedAt: null };
}

describe("文案生成 worker", () => {
  it("队列空时这一轮什么都不跑", async () => {
    const store = memoryStore();
    const worker = createCopyWorker({ store, generate: async () => undefined, now: () => NOW });

    expect(await worker.runOnce()).toEqual({ ran: false });
    expect(store.finishes).toEqual([]);
  });

  it("认领一条就调一次生成，成功后这条记录消失（MUST 5）", async () => {
    const store = memoryStore([pendingJob("task-1")]);
    const generated: string[] = [];
    const worker = createCopyWorker({
      store,
      generate: async (taskId) => {
        generated.push(taskId);
      },
      now: () => NOW,
    });

    expect(await worker.runOnce()).toEqual({ ran: true, taskId: "task-1", status: "done" });
    expect(generated).toEqual(["task-1"]);
    expect(store.jobs.has("task-1")).toBe(false);
    // 一条任务只跑一次：下一轮队列已经空了。
    expect(await worker.runOnce()).toEqual({ ran: false });
  });

  it("生成失败时把可读原因写在这条记录上，队列不倒退（MUST 6）", async () => {
    const store = memoryStore([pendingJob("task-2")]);
    const worker = createCopyWorker({
      store,
      generate: async () => {
        throw new StageError("gateway_not_configured", "文案生成网关未配置，请到设置页填写地址");
      },
      now: () => NOW,
    });

    expect(await worker.runOnce()).toEqual({ ran: true, taskId: "task-2", status: "failed" });
    const failed = store.jobs.get("task-2");
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toMatchObject({
      code: "gateway_not_configured",
      message: "文案生成网关未配置，请到设置页填写地址",
    });
  });

  it("重启时把残留的生成中改判为失败，界面不会一直等（MUST 6）", async () => {
    const store = memoryStore([{ ...pendingJob("task-3"), status: "running" }]);
    const worker = createCopyWorker({ store, generate: async () => undefined, now: () => NOW });

    expect(await worker.recover()).toBe(1);
    const failed = store.jobs.get("task-3");
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toMatchObject({ code: COPY_JOB_ERROR_CODES.interrupted });
    expect(`${(failed?.error as { message: string }).message}`).toContain("中断");
  });
});
