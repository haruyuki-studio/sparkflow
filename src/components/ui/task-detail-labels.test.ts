import { describe, expect, it } from "vitest";

import {
  aspectRatioOf,
  checkStateOf,
  deleteConfirmOf,
  detailActions,
  seamNoteOf,
  statusPillTone,
} from "./task-detail-labels";

/**
 * 任务详情三处展示映射（`docs/prd/03-tasks.md` AC-03-5、AC-03-7，`docs/prd/05-validation.md` AC-05-8）。
 *
 * 断言的是「哪个状态下出哪条按钮」「接缝条写哪句话」「确认框文案是什么」，
 * 不看像素：排版与真实点击由 `tests/e2e/task-detail.spec.ts` 覆盖。
 */
describe("底部动作按状态给出（AC-03-5）", () => {
  it("草稿给开始执行与继续配置，再加删除（MKACG-1104 AC-1）", () => {
    expect(detailActions({ status: "draft", allPassed: false })).toEqual([
      { id: "start", label: "开始执行", variant: "primary" },
      { id: "continue", label: "继续配置", variant: "secondary" },
      { id: "delete", label: "删除", variant: "danger" },
    ]);
  });

  it("待校验且五项全通过时给通过并完成", () => {
    const actions = detailActions({ status: "review", allPassed: true });

    expect(actions.map((action) => action.label)).toEqual(["通过并完成", "删除"]);
  });

  it("待校验且有未通过项时同时给按建议重做与仍然通过", () => {
    const actions = detailActions({ status: "review", allPassed: false });

    expect(actions.map((action) => action.id)).toEqual(["rework", "manual-approve", "delete"]);
    expect(actions.map((action) => action.label)).toEqual(["按建议重做", "仍然通过", "删除"]);
  });

  it("进行中与已完成不提供状态写入动作，只留删除", () => {
    for (const status of ["running", "done", "failed"]) {
      expect(detailActions({ status, allPassed: false }).map((action) => action.id)).toEqual([
        "delete",
      ]);
    }
  });

  it("没有判定结果时不算全通过，按未全通过给动作", () => {
    expect(detailActions({ status: "review", allPassed: false }).map((action) => action.id)).toContain(
      "manual-approve",
    );
  });
});

describe("接缝落差条（AC-2）", () => {
  it("有结果时逐字用校验模块拼好的那一句", () => {
    expect(seamNoteOf({ display: "接缝落差 0.42 · 阈值 1.3 · 通过", passed: true })).toEqual({
      text: "接缝落差 0.42 · 阈值 1.3 · 通过",
      tone: "positive",
    });
  });

  it("未通过时用危险色", () => {
    expect(seamNoteOf({ display: "接缝落差 3.00 · 阈值 1.3 · 未通过", passed: false })).toEqual({
      text: "接缝落差 3.00 · 阈值 1.3 · 未通过",
      tone: "danger",
    });
  });

  it("没有接缝记录时写未判定，不写通过（AC-05-8）", () => {
    expect(seamNoteOf(null)).toEqual({ text: "原始输出接缝落差未判定", tone: "warning" });
  });
});

describe("删除确认文案（AC-03-7）", () => {
  it("标题与说明逐字符合 PRD MUST 7", () => {
    expect(deleteConfirmOf("四方连续 · 云纹布")).toEqual({
      title: "删除这个任务？",
      description: "「四方连续 · 云纹布」的成品图与配套文案会一并移除，不可恢复。",
      confirmLabel: "删除",
    });
  });
});

describe("自检项的显示（AC-05-8）", () => {
  it("通过、待确认、未判定三态各有自己的字与色", () => {
    expect(checkStateOf(true)).toEqual({ label: "通过", tone: "positive" });
    expect(checkStateOf(false)).toEqual({ label: "待确认", tone: "warning" });
    expect(checkStateOf(null)).toEqual({ label: "未判定", tone: "neutral" });
  });
});

describe("成品图比例", () => {
  it("四方连续固定 1:1，其余按参数", () => {
    expect(aspectRatioOf("seamless", "3:4")).toBe("1 / 1");
    expect(aspectRatioOf("compose", "3:4")).toBe("3 / 4");
  });

  it("参数缺失或写坏时退回 4:3", () => {
    expect(aspectRatioOf("compose", null)).toBe("4 / 3");
    expect(aspectRatioOf("compose", "宽高")).toBe("4 / 3");
    expect(aspectRatioOf("compose", "0:0")).toBe("4 / 3");
  });
});

describe("状态徽章的语气（AC-D-1）", () => {
  it("五档任务状态各走自己的色调，失败走危险色", () => {
    expect(statusPillTone("draft")).toBe("draft");
    expect(statusPillTone("running")).toBe("running");
    expect(statusPillTone("review")).toBe("review");
    expect(statusPillTone("done")).toBe("done");
    expect(statusPillTone("failed")).toBe("bad");
  });

  it("不认识的取值退回中性色，不把颜色算成业务判断", () => {
    expect(statusPillTone("weird")).toBe("neutral");
  });
});
