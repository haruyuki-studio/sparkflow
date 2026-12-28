import { describe, expect, it } from "vitest";
import {
  TASK_PARAM_DEFAULTS,
  TASK_PURPOSE_SLOTS,
  TASK_RATIOS,
  TASK_STATUS_FILTERS,
  TASK_STATUS_LABELS,
  TASK_STEPS,
  createTaskSchema,
  listTasksQuerySchema,
} from "./schema";

/**
 * 任务登记表与写入参数（docs/prd/00-overview.md 第 2、3、7 节、docs/prd/03-tasks.md AC-3）。
 *
 * 五步名称、状态文案、参数默认值与非法值都锁在这里：向导与列表读同一份登记表。
 */
const composeBody = {
  purpose: "compose",
  assetIds: [
    { role: "motif", assetId: "asset-motif" },
    { role: "scene", assetId: "asset-scene" },
  ],
  ratio: "4:3",
  material: "TPU",
  outputSize: "8K",
  sceneStyle: "奶油原木",
};

describe("五步流程与状态登记表", () => {
  it("AC-1 步骤条恰好五项，名称与顺序与总览第 3 节逐字一致", () => {
    expect(TASK_STEPS).toEqual(["素材与用途", "确认参数", "执行", "校验与评审", "输出与交付"]);
  });

  it("状态文案与任务列表的 chip 一致", () => {
    expect(TASK_STATUS_LABELS).toEqual({
      draft: "草稿",
      running: "进行中",
      review: "待校验",
      done: "已完成",
      failed: "失败",
    });
  });

  it("列表状态筛选是五项，第一项是「全部」（空值）", () => {
    expect(TASK_STATUS_FILTERS.map((filter) => filter.label)).toEqual([
      "全部",
      "待校验",
      "进行中",
      "草稿",
      "已完成",
    ]);
    expect(TASK_STATUS_FILTERS[0].value).toBe("");
  });

  it("四种用途的槽位需求与 PRD 第 2 节素材组合一致", () => {
    expect(TASK_PURPOSE_SLOTS).toEqual({
      compose: ["motif", "scene"],
      white: ["white"],
      seamless: ["motif"],
      scene: ["motif"],
    });
  });
});

describe("新建任务的参数校验", () => {
  it("AC-3 合法请求通过，统一光影默认开", () => {
    const parsed = createTaskSchema.parse(composeBody);

    expect(parsed.unifyLight).toBe(true);
    expect(parsed.ratio).toBe("4:3");
    expect(parsed.material).toBe("TPU");
    expect(parsed.outputSize).toBe("8K");
  });

  it("AC-3 参数默认值与设置页登记表一致", () => {
    expect(TASK_PARAM_DEFAULTS).toEqual({
      ratio: "4:3",
      material: "TPU",
      outputSize: "8K",
      unifyLight: true,
    });
    expect(TASK_RATIOS).toEqual(["4:3", "3:4", "1:1"]);
  });

  it("AC-3 比例不在可选范围内时拒绝", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, ratio: "16:9" }).success).toBe(false);
  });

  it("AC-3 材质质感不在可选范围内时拒绝", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, material: "丝绸" }).success).toBe(false);
  });

  it("AC-3 输出尺寸不在可选范围内时拒绝", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, outputSize: "16K" }).success).toBe(false);
  });

  it("AC-3 用途不在四类之内时拒绝", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, purpose: "poster" }).success).toBe(false);
  });

  it("AC-3 一张素材都没选时拒绝", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, assetIds: [] }).success).toBe(false);
  });

  it("AC-3 槽位不是三种素材类型之一时拒绝", () => {
    expect(
      createTaskSchema.safeParse({
        ...composeBody,
        assetIds: [{ role: "background", assetId: "asset-motif" }],
      }).success,
    ).toBe(false);
  });

  it("AC-3 白底处理带场景风格时拒绝，并指出是哪个字段", () => {
    const result = createTaskSchema.safeParse({
      purpose: "white",
      assetIds: [{ role: "white", assetId: "asset-white" }],
      ratio: "1:1",
      material: "棉麻",
      outputSize: "4K",
      sceneStyle: "奶油原木",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["sceneStyle"]);
    expect(result.error?.issues[0]?.message).toBe("这个用途没有场景风格参数");
  });

  it("贴图合成不选场景风格也合法", () => {
    expect(
      createTaskSchema.safeParse({ ...composeBody, sceneStyle: undefined }).success,
    ).toBe(true);
  });
});

describe("列表查询参数", () => {
  it("搜索词与状态可同时给出", () => {
    expect(listTasksQuerySchema.parse({ q: "奶油", status: "review" })).toEqual({
      q: "奶油",
      status: "review",
    });
  });

  it("状态不在五个取值内时拒绝", () => {
    expect(listTasksQuerySchema.safeParse({ status: "archived" }).success).toBe(false);
  });
});
