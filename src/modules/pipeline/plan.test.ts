import { describe, expect, it } from "vitest";
import { promptPanelOrderOf, sortByStageOrder, stagePlanOf } from "./plan";

/**
 * 按用途展开四段计划（PRD AC-04-1：四段顺序固定、名称逐字一致）。
 *
 * 名称是界面与 PRD 的对照口径，所以这里逐字断言，不用别名或缩写。
 */

const EXPECTED = {
  compose: [
    ["read", "读取素材"],
    ["compose", "贴图合成"],
    ["selfcheck", "自检（接缝 · 光影）"],
    ["emit", "输出成品"],
  ],
  white: [
    ["read", "读取素材"],
    ["weave", "抹除印花与杂物"],
    ["fiber", "保留织物肌理"],
    ["emit", "输出成品"],
  ],
  seamless: [
    ["read", "读取素材"],
    ["tile", "生成四方连续"],
    ["seamcheck", "接缝自检"],
    ["emit", "输出成品"],
  ],
  scene: [
    ["read", "读取素材"],
    ["scene", "生成场景"],
    ["enlight", "统一光影"],
    ["emit", "输出成品"],
  ],
} as const;

describe("stagePlanOf", () => {
  for (const [purpose, expected] of Object.entries(EXPECTED)) {
    it(`AC-04-1 ${purpose} 用途的四段顺序与名称`, () => {
      const plan = stagePlanOf(purpose);

      expect(plan.map((entry) => entry.key)).toEqual(expected.map(([key]) => key));
      expect(plan.map((entry) => entry.name)).toEqual(expected.map(([, name]) => name));
      expect(plan.map((entry) => entry.index)).toEqual([0, 1, 2, 3]);
      expect(plan.every((entry) => entry.action.length > 0 && entry.logHint.length > 0)).toBe(true);
    });
  }

  it("未知用途直接报参数错，不静默回退到某个默认用途", () => {
    expect(() => stagePlanOf("collage")).toThrowError(/未知的任务用途/);
  });

});

describe("sortByStageOrder", () => {
  it("把查回来的阶段排回计划顺序", () => {
    // 数据库不保证行序（行会被反复 UPDATE），这里模拟乱序返回。
    const rows = [
      { key: "emit", status: "pending" },
      { key: "read", status: "done" },
      { key: "selfcheck", status: "pending" },
      { key: "compose", status: "done" },
    ];

    expect(sortByStageOrder(rows).map((row) => row.key)).toEqual([
      "read",
      "compose",
      "selfcheck",
      "emit",
    ]);
  });

  it("不认识的 key 排到最后，已登记阶段的相对顺序不受影响", () => {
    const rows = [{ key: "unknown" }, { key: "emit" }, { key: "read" }];

    expect(sortByStageOrder(rows).map((row) => row.key)).toEqual(["read", "emit", "unknown"]);
  });
});

describe("promptPanelOrderOf", () => {
  it("AC-F05-4 生成场景把 scene 段排在最前，其余仍按计划顺序", () => {
    const promptOf = ({ key }: { key: string }) => ({ key, prompt: `${key} 的提示词` });
    const stages = stagePlanOf("scene").map((entry) => promptOf({ key: entry.key }));

    expect(promptPanelOrderOf("scene", stages).map((stage) => stage.key)).toEqual([
      "scene",
      "read",
      "enlight",
      "emit",
    ]);
  });

  it("没登记主段的用途保持计划顺序，内容与数量都不动", () => {
    const stages = stagePlanOf("compose").map((entry) => ({ key: entry.key }));

    const ordered = promptPanelOrderOf("compose", stages);

    expect(ordered.map((stage) => stage.key)).toEqual(["read", "compose", "selfcheck", "emit"]);
    // 返回新数组，不就地改调用方给的那一份。
    expect(ordered).not.toBe(stages);
  });
});
