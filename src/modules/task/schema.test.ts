import { describe, expect, it } from "vitest";
import {
  TASK_CATEGORIES,
  TASK_PARAM_DEFAULTS,
  TASK_PURPOSE_SLOTS,
  TASK_RATIOS,
  TASK_SURFACES,
  TASK_STATUS_FILTERS,
  TASK_STATUS_LABELS,
  TASK_STEPS,
  createTaskSchema,
  listTasksQuerySchema,
  updateTaskParamsSchema,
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
      category: "桌布",
      surface: "餐桌",
      unifyLight: true,
    });
    expect(TASK_RATIOS).toEqual(["4:3", "3:4", "1:1"]);
  });

  it("AC-F06-2 品类与承载物的选项只在登记表里写一次", () => {
    expect(TASK_CATEGORIES).toEqual(["桌布", "餐桌垫", "电视柜垫", "洗衣机垫", "地垫"]);
    expect(TASK_SURFACES).toEqual(["餐桌", "餐边柜", "书桌"]);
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

  it("AC-F06-2 品类不在登记值里时拒绝", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, category: "抱枕套" }).success).toBe(false);
  });

  it("AC-F06-2 品类不传时取默认「桌布」", () => {
    const parsed = createTaskSchema.parse({ ...composeBody, category: undefined });

    expect(parsed.category).toBe("桌布");
  });

  it("AC-F06-2 承载物不在登记值里时拒绝", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, surface: "床" }).success).toBe(false);
  });

  it("AC-F06-2 贴图合成与生成场景可以带承载物", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, surface: "书桌" }).success).toBe(true);
    expect(
      createTaskSchema.safeParse({
        purpose: "scene",
        assetIds: [{ role: "motif", assetId: "asset-motif" }],
        ratio: "4:3",
        material: "TPU",
        outputSize: "8K",
        surface: "餐边柜",
      }).success,
    ).toBe(true);
  });

  it("AC-F06-2 白底处理与四方连续带承载物时拒绝，并指出是哪个字段", () => {
    for (const purpose of ["white", "seamless"] as const) {
      const result = createTaskSchema.safeParse({
        purpose,
        assetIds: [
          purpose === "white"
            ? { role: "white", assetId: "asset-white" }
            : { role: "motif", assetId: "asset-motif" },
        ],
        ratio: "1:1",
        material: "棉麻",
        outputSize: "4K",
        surface: "书桌",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["surface"]);
      expect(result.error?.issues[0]?.message).toBe("这个用途没有承载物参数");
    }
  });

  it("AC-F06-2 继续配置的请求体同样收品类与承载物，品类缺省取默认值", () => {
    const parsed = updateTaskParamsSchema.parse({ ratio: "1:1", material: "棉麻", outputSize: "4K" });

    expect(parsed.category).toBe("桌布");
    expect(parsed.surface).toBeUndefined();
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

describe("自定义输出尺寸（F-08）", () => {
  it("AC-F08-1 像素直写通过，乘号写 x 或 × 都收，解析后统一成 宽x高", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, outputSize: "1024x1024" }).success).toBe(true);

    const parsed = createTaskSchema.parse({ ...composeBody, outputSize: "1024×1536" });

    expect(parsed.outputSize).toBe("1024x1536");
  });

  it("AC-F08-1 边界值 512 与 8192 都收", () => {
    expect(createTaskSchema.safeParse({ ...composeBody, outputSize: "512x8192" }).success).toBe(true);
    expect(createTaskSchema.safeParse({ ...composeBody, outputSize: "512x512" }).success).toBe(true);
  });

  it("AC-F08-1 低于下限、超过上限、不是 32 的倍数、不是尺寸写法，都报同一条提示", () => {
    const messages = ["500x500", "9000x9000", "1000x1000", "abc"].map((outputSize) => {
      const result = createTaskSchema.safeParse({ ...composeBody, outputSize });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["outputSize"]);
      return result.error?.issues[0]?.message;
    });

    expect(messages).toEqual(Array(4).fill("尺寸像素要 512–8192 之间、32 的倍数"));
  });

  it("AC-F08-1 继续配置的请求体同样收像素直写", () => {
    const parsed = updateTaskParamsSchema.parse({
      ratio: "4:3",
      material: "TPU",
      outputSize: "1024x1536",
    });

    expect(parsed.outputSize).toBe("1024x1536");
  });
});
