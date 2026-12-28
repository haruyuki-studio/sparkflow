import { describe, expect, it } from "vitest";

import { WORKBENCH_RECENT_LIMIT, WORKBENCH_STATS } from "./constants";
import {
  buildWorkbenchStats,
  newestArtifactUrl,
  promoNoticeVisible,
  recentArtifactCards,
  type ArtifactCandidate,
} from "./overview";

/**
 * 工作台概览的纯逻辑（MKACG-1077 AC-3）。
 *
 * 三件事各自锁一条：统计口径（MUST 1）、最近成品的排序与截断（8 张上限）、
 * 大促提醒的开关行为（AC-01-5）。
 */

describe("AC-3 统计聚合", () => {
  it("四项统计按登记的键与顺序输出，数值照抄计数结果", () => {
    const stats = buildWorkbenchStats({ review: 2, running: 1, assets: 5, done: 3 });

    expect(stats.map((stat) => stat.key)).toEqual(WORKBENCH_STATS.map((def) => def.key));
    expect(stats.map((stat) => stat.value)).toEqual([2, 1, 5, 3]);
  });

  it("0 也照常输出，不隐藏统计块（隐藏只发生在侧栏计数徽标上）", () => {
    const stats = buildWorkbenchStats({ review: 0, running: 0, assets: 0, done: 0 });

    expect(stats).toHaveLength(4);
    expect(stats.every((stat) => stat.value === 0)).toBe(true);
  });
});

describe("AC-3 最近成品的排序与截断", () => {
  function candidate(
    taskId: string,
    updatedAt: string,
    imageUrl: string | null = `/api/files/artifacts/${taskId}`,
  ): ArtifactCandidate {
    return { taskId, title: `任务 ${taskId}`, purpose: "compose", updatedAt, imageUrl };
  }

  it("按任务最近改动倒序排列，与入参顺序无关", () => {
    const cards = recentArtifactCards([
      candidate("a", "2026-12-28T10:00:00.000Z"),
      candidate("c", "2026-12-28T12:00:00.000Z"),
      candidate("b", "2026-12-28T11:00:00.000Z"),
    ]);

    expect(cards.map((card) => card.taskId)).toEqual(["c", "b", "a"]);
  });

  it("多于 8 张时只留最近的 8 张", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      candidate(`t${index}`, `2026-12-28T${String(index).padStart(2, "0")}:00:00.000Z`),
    );

    const cards = recentArtifactCards(many);

    expect(WORKBENCH_RECENT_LIMIT).toBe(8);
    expect(cards).toHaveLength(8);
    expect(cards.map((card) => card.taskId)).toEqual([
      "t11",
      "t10",
      "t9",
      "t8",
      "t7",
      "t6",
      "t5",
      "t4",
    ]);
  });

  it("没有成品图的任务不占卡位，也不拿下一张图顶替", () => {
    const cards = recentArtifactCards([
      candidate("with", "2026-12-28T10:00:00.000Z"),
      candidate("without", "2026-12-28T11:00:00.000Z", null),
    ]);

    expect(cards.map((card) => card.taskId)).toEqual(["with"]);
  });

  it("一次执行里最新的成品图：取第一个带成品的执行", () => {
    expect(
      newestArtifactUrl([
        { artifact: null },
        { artifact: { url: "/api/files/artifacts/newer" } },
        { artifact: { url: "/api/files/artifacts/older" } },
      ]),
    ).toBe("/api/files/artifacts/newer");

    expect(newestArtifactUrl([{ artifact: null }])).toBeNull();
    expect(newestArtifactUrl([])).toBeNull();
  });
});

describe("AC-3 大促提醒的开关行为", () => {
  it("设置里关掉后不渲染", () => {
    expect(promoNoticeVisible({ promoNotice: false })).toBe(false);
  });

  it("打开时渲染", () => {
    expect(promoNoticeVisible({ promoNotice: true })).toBe(true);
  });

  it("设置里还没写过这一项时按默认开处理", () => {
    expect(promoNoticeVisible({})).toBe(true);
  });
});
