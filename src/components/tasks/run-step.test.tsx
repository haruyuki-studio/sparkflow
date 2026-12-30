// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunDetail, RunStageView } from "@/modules/pipeline/service";
import { PURPOSE_STAGE_KEYS, PURPOSE_STAGE_LOGS, STAGE_KEY_LABELS } from "@/modules/pipeline/constants";
import { summarizeProgress } from "@/modules/pipeline/progress";
import type { TaskPurpose } from "@/modules/task/schema";
import { RunStep } from "./run-step";

/**
 * 执行步的读侧契约（docs/prd/03-tasks.md 第 3 步、PRD AC-04-5）。
 *
 * 只断言两件事：轮询一次读失败不能让进度永久冻结；四行文案来自模块常量而不是组件里写死。
 * 排版与视觉（4:3 预览、等待浮层、指示点动效）由 `tests/e2e/pipeline.spec.ts` 与截图验收。
 */
const fetchJson = vi.hoisted(() => vi.fn());
vi.mock("@/components/api", () => ({ fetchJson }));

function stagesOf(purpose: TaskPurpose, statuses: readonly string[]): RunStageView[] {
  return PURPOSE_STAGE_KEYS[purpose].map((key, index) => ({
    key,
    name: STAGE_KEY_LABELS[key],
    status: statuses[index] ?? "pending",
    log: statuses[index] === "done" ? PURPOSE_STAGE_LOGS[purpose][index] : null,
    error: null,
    startedAt: null,
    finishedAt: null,
  }));
}

function runDetail(
  purpose: TaskPurpose,
  status: string,
  statuses: readonly string[],
): RunDetail {
  const stages = stagesOf(purpose, statuses);
  return {
    id: "run-1",
    taskId: "task-1",
    attempt: 1,
    status,
    startedAt: null,
    finishedAt: null,
    error: null,
    judgeError: null,
    stages,
    // 进度用真实计算函数，避免夹具自己算一套、和实现走偏。
    progress: summarizeProgress(stages),
    artifact: null,
  };
}

beforeEach(() => {
  fetchJson.mockReset();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("执行步的轮询", () => {
  it("AC-04-5 轮询失败一次后继续按周期重试，进度不会冻结在等待浮层", async () => {
    const waiting = runDetail("compose", "pending", ["pending", "pending", "pending", "pending"]);
    const running = runDetail("compose", "running", ["done", "running", "pending", "pending"]);

    fetchJson
      .mockResolvedValueOnce({ runs: [waiting] })
      .mockRejectedValueOnce(new Error("加载执行进度失败，请稍后重试"))
      .mockResolvedValue({ runs: [running] });

    render(<RunStep taskId="task-1" purpose="compose" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // 第一轮轮询失败：错误要让用户看见，但轮询不能就此停下。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByRole("alert").textContent).toContain("加载执行进度失败");

    // 第二轮轮询成功：错误消失，进度条读到真实的第 2 段。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("进行中")).toBeTruthy();
    expect(screen.getByText("1 / 4 段")).toBeTruthy();
  });
});

describe("执行步的文案来源", () => {
  it("AC-04-5 四行段名与日志基线取自模块常量，四类用途各显示自己那四段", async () => {
    fetchJson.mockResolvedValue({
      runs: [runDetail("white", "running", ["done", "running", "pending", "pending"])],
    });

    render(<RunStep taskId="task-1" purpose="white" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    for (const name of PURPOSE_STAGE_KEYS.white.map((key) => STAGE_KEY_LABELS[key])) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    // 白底处理不该出现贴图合成那四段的文案。
    expect(screen.queryByText(STAGE_KEY_LABELS.compose)).toBeNull();
    expect(screen.queryByText(STAGE_KEY_LABELS.selfcheck)).toBeNull();
    // 未跑完的段显示计划里的日志基线，而不是重复右侧的状态文字。
    expect(screen.getAllByText(PURPOSE_STAGE_LOGS.white[2]).length).toBeGreaterThan(0);
  });
});
