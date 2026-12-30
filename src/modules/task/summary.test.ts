import { describe, expect, it } from "vitest";
import { buildTaskSummaryRows } from "./summary";

/**
 * 任务摘要的文本拼装（docs/design/workbench.md §7.5 第 2 步右栏、AC-3）。
 *
 * 摘要行只写已经定下来的东西，缺的槽位写「—」，不省略整行。
 * 品类对四条用途都有一行；承载物与场景风格只对贴图合成与生成场景有（AC-F06-3）。
 */
describe("任务摘要", () => {
  it("AC-3 贴图合成有场景风格行，素材按槽位顺序用 + 连接", () => {
    expect(
      buildTaskSummaryRows({
        purpose: "compose",
        ratio: "4:3",
        outputSize: "8K",
        material: "TPU",
        sceneStyle: "奶油原木",
        category: "餐桌垫",
        surface: "书桌",
        assets: [
          { role: "motif", name: "碎花布" },
          { role: "scene", name: "奶油餐桌" },
        ],
      }),
    ).toEqual([
      { label: "用途", value: "贴图合成" },
      { label: "比例 / 尺寸", value: "4:3 · 8K" },
      { label: "材质质感", value: "TPU" },
      { label: "品类", value: "餐桌垫" },
      { label: "承载物", value: "书桌" },
      { label: "场景风格", value: "奶油原木" },
      { label: "素材", value: "碎花布 + 奶油餐桌" },
    ]);
  });

  it("AC-3 白底处理没有场景风格行，即使传了值也不显示", () => {
    const rows = buildTaskSummaryRows({
      purpose: "white",
      ratio: "1:1",
      outputSize: "4K",
      material: "棉麻",
      sceneStyle: "奶油原木",
      assets: [{ role: "white", name: "白底餐垫" }],
    });

    expect(rows.map((row) => row.label)).toEqual([
      "用途",
      "比例 / 尺寸",
      "材质质感",
      "品类",
      "素材",
    ]);
    expect(rows.at(-1)?.value).toBe("白底餐垫");
  });

  it("AC-3 贴图合成没选场景风格时不显示场景风格行", () => {
    const rows = buildTaskSummaryRows({
      purpose: "compose",
      ratio: "3:4",
      outputSize: "2K",
      material: "仿布",
      assets: [{ role: "motif", name: "碎花布" }],
    });

    expect(rows.some((row) => row.label === "场景风格")).toBe(false);
  });

  it("AC-3 缺的槽位写「—」，让人看出哪一格还没配", () => {
    const rows = buildTaskSummaryRows({
      purpose: "compose",
      ratio: "4:3",
      outputSize: "8K",
      material: "TPU",
      assets: [{ role: "motif", name: "碎花布" }],
    });

    expect(rows.at(-1)).toEqual({ label: "素材", value: "碎花布 + —" });
  });

  it("AC-F06-3 品类与承载物缺值时写「—」，不省略整行", () => {
    const rows = buildTaskSummaryRows({
      purpose: "compose",
      ratio: "4:3",
      outputSize: "8K",
      material: "TPU",
      assets: [{ role: "motif", name: "碎花布" }],
    });

    expect(rows.find((row) => row.label === "品类")).toEqual({ label: "品类", value: "—" });
    expect(rows.find((row) => row.label === "承载物")).toEqual({ label: "承载物", value: "—" });
  });

  it("AC-F06-5 白底处理的摘要没有承载物行，品类照常显示", () => {
    const rows = buildTaskSummaryRows({
      purpose: "white",
      ratio: "1:1",
      outputSize: "4K",
      material: "棉麻",
      category: "洗衣机垫",
      surface: "书桌",
      assets: [{ role: "white", name: "白底餐垫" }],
    });

    expect(rows.some((row) => row.label === "承载物")).toBe(false);
    expect(rows.find((row) => row.label === "品类")).toEqual({ label: "品类", value: "洗衣机垫" });
  });

  it("AC-3 素材顺序按槽位顺序，不按传入顺序", () => {
    const rows = buildTaskSummaryRows({
      purpose: "compose",
      ratio: "4:3",
      outputSize: "8K",
      material: "TPU",
      assets: [
        { role: "scene", name: "奶油餐桌" },
        { role: "motif", name: "碎花布" },
      ],
    });

    expect(rows.at(-1)?.value).toBe("碎花布 + 奶油餐桌");
  });
});

describe("自定义输出尺寸的摘要文案（F-08）", () => {
  it("AC-F08-3 像素直写的尺寸在比例 / 尺寸行写成 宽×高", () => {
    const rows = buildTaskSummaryRows({
      purpose: "seamless",
      ratio: "4:3",
      outputSize: "1024x1536",
      material: "TPU",
      assets: [{ role: "motif", name: "碎花布" }],
    });

    expect(rows.find((row) => row.label === "比例 / 尺寸")?.value).toBe("4:3 · 1024×1536");
  });
});
