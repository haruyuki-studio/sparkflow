import { describe, expect, it } from "vitest";
import {
  isActiveRunStatus,
  nextStageIndex,
  summarizeProgress,
  taskStatusForRun,
  taskStatusWithRun,
  truncateStageLog,
  type StageProgressInput,
} from "./progress";
import { MAX_STAGE_LOG_LENGTH } from "./constants";

/**
 * 进度与状态的纯计算（MKACG-1071）。
 *
 * 用例标题带 PRD 编号：AC-04-5 是「执行中显示当前段与 n/4」，
 * AC-04-2 是「第 2 段失败后任务进 failed」，两者都落在这几个纯函数上。
 */

function stage(key: string, name: string, status: string, log: string | null = null): StageProgressInput {
  return { key, name, status, log, error: null };
}

const FOUR = [
  stage("read", "读取素材", "pending"),
  stage("compose", "贴图合成", "pending"),
  stage("selfcheck", "自检（接缝 · 光影）", "pending"),
  stage("emit", "输出成品", "pending"),
];

function withStatuses(statuses: readonly string[]): StageProgressInput[] {
  return FOUR.map((item, index) => ({ ...item, status: statuses[index] }));
}

describe("summarizeProgress", () => {
  it("AC-04-5 全部等待时进度为 0/4、当前段是第 1 段", () => {
    const progress = summarizeProgress(withStatuses(["pending", "pending", "pending", "pending"]));
    expect(progress.done).toBe(0);
    expect(progress.total).toBe(4);
    expect(progress.percent).toBe(0);
    expect(progress.currentIndex).toBe(0);
    expect(progress.currentKey).toBe("read");
    expect(progress.finished).toBe(false);
  });

  it("AC-04-5 第 3 段在跑时显示 2/4、当前段是第 3 段", () => {
    const progress = summarizeProgress(withStatuses(["done", "done", "running", "pending"]));
    expect(progress.done).toBe(2);
    expect(progress.percent).toBe(50);
    expect(progress.currentIndex).toBe(2);
    expect(progress.currentName).toBe("自检（接缝 · 光影）");
    expect(progress.finished).toBe(false);
  });

  it("AC-04-5 四段全部完成时进度为 4/4、百分比 100", () => {
    const progress = summarizeProgress(withStatuses(["done", "done", "done", "done"]));
    expect(progress.done).toBe(4);
    expect(progress.percent).toBe(100);
    expect(progress.finished).toBe(true);
    expect(progress.currentKey).toBeNull();
    expect(progress.currentIndex).toBe(4);
  });

  it("AC-04-2 第 2 段失败时失败段不计入完成数", () => {
    const progress = summarizeProgress(withStatuses(["done", "failed", "pending", "pending"]));
    expect(progress.done).toBe(1);
    expect(progress.percent).toBe(25);
    expect(progress.failedIndex).toBe(1);
    // 后续段仍是 pending，界面靠 finished=false 继续显示「等待」而不是「已完成」。
    expect(progress.finished).toBe(false);
  });
});

describe("nextStageIndex", () => {
  it("有段在跑时它就是当前段", () => {
    expect(nextStageIndex(withStatuses(["done", "running", "pending", "pending"]))).toBe(1);
  });

  it("没有段在跑时取第一个等待的段", () => {
    expect(nextStageIndex(withStatuses(["done", "done", "pending", "pending"]))).toBe(2);
  });

  it("全部进入终态时没有当前段", () => {
    expect(nextStageIndex(withStatuses(["done", "failed", "done", "done"]))).toBeNull();
  });
});

describe("truncateStageLog", () => {
  it("换行与连续空白压成一行", () => {
    expect(truncateStageLog("  已读取图案源图\n与场景底图  ")).toBe("已读取图案源图 与场景底图");
  });

  it("超长日志截断到上限以内并以省略号收尾", () => {
    const long = "上游返回".repeat(100);
    const result = truncateStageLog(long);
    expect(result.length).toBeLessThanOrEqual(MAX_STAGE_LOG_LENGTH);
    expect(result.endsWith("…")).toBe(true);
  });

  it("刚好等于上限时不截断", () => {
    const exact = "日".repeat(MAX_STAGE_LOG_LENGTH);
    expect(truncateStageLog(exact)).toBe(exact);
  });
});

describe("taskStatusForRun", () => {
  it("AC-04-2 执行失败时任务进 failed", () => {
    expect(taskStatusForRun("failed")).toBe("failed");
  });

  it("四段完成时任务进 review，等校验模块判定", () => {
    expect(taskStatusForRun("done")).toBe("review");
  });

  it("还在排队或执行中时任务是 running", () => {
    expect(taskStatusForRun("pending")).toBe("running");
    expect(taskStatusForRun("running")).toBe("running");
  });
});

describe("isActiveRunStatus", () => {
  it("排队与执行中算活跃，落定与没有执行都不算", () => {
    expect(isActiveRunStatus("pending")).toBe(true);
    expect(isActiveRunStatus("running")).toBe(true);
    expect(isActiveRunStatus("done")).toBe(false);
    expect(isActiveRunStatus("failed")).toBe(false);
    expect(isActiveRunStatus(null)).toBe(false);
  });
});

describe("taskStatusWithRun（MKACG-1104）", () => {
  it("草稿刚入队、worker 还没认领时，显示状态已由最新执行派生为进行中", () => {
    expect(taskStatusWithRun("draft", "pending")).toBe("running");
    expect(taskStatusWithRun("draft", "running")).toBe("running");
  });

  it("没有执行或最新执行已落定时，草稿仍是草稿", () => {
    expect(taskStatusWithRun("draft", null)).toBe("draft");
    expect(taskStatusWithRun("draft", "done")).toBe("draft");
    expect(taskStatusWithRun("draft", "failed")).toBe("draft");
  });

  it("非草稿状态原样返回，不按执行重算", () => {
    expect(taskStatusWithRun("review", "pending")).toBe("review");
    expect(taskStatusWithRun("done", null)).toBe("done");
    expect(taskStatusWithRun("failed", "failed")).toBe("failed");
  });
});
