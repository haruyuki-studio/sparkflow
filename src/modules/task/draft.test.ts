import { describe, expect, it } from "vitest";
import { buildTaskDraft, deriveTaskTitle, type TaskAssetFacts } from "./draft";
import type { CreateTaskInput } from "./schema";

/**
 * 任务草稿的生成（docs/prd/03-tasks.md MUST 4：参数在创建时固化）。
 *
 * 标题从用途与主素材名派生；没有场景风格的用途不落 `sceneStyle`。
 */
const motif: TaskAssetFacts = {
  role: "motif",
  assetId: "asset-motif",
  name: "碎花布",
  kind: "motif",
};
const scene: TaskAssetFacts = {
  role: "scene",
  assetId: "asset-scene",
  name: "奶油餐桌",
  kind: "scene",
};
const white: TaskAssetFacts = {
  role: "white",
  assetId: "asset-white",
  name: "白底餐垫",
  kind: "white",
};

const composeInput: CreateTaskInput = {
  purpose: "compose",
  assetIds: [
    { role: "motif", assetId: "asset-motif" },
    { role: "scene", assetId: "asset-scene" },
  ],
  ratio: "4:3",
  material: "TPU",
  outputSize: "8K",
  sceneStyle: "奶油原木",
  unifyLight: true,
};

describe("任务标题派生", () => {
  it("贴图合成取图案源图的名字，不取场景底图", () => {
    expect(deriveTaskTitle("compose", [scene, motif])).toBe("贴图合成 · 碎花布");
  });

  it("白底处理取白底底图的名字", () => {
    expect(deriveTaskTitle("white", [white])).toBe("白底处理 · 白底餐垫");
  });

  it("没有素材时标题只有用途名，不编造素材名", () => {
    expect(deriveTaskTitle("seamless", [])).toBe("四方连续");
  });
});

describe("任务草稿固化参数", () => {
  it("AC-3 贴图合成保留场景风格与统一光影", () => {
    expect(buildTaskDraft(composeInput, [motif, scene])).toEqual({
      title: "贴图合成 · 碎花布",
      purpose: "compose",
      ratio: "4:3",
      material: "TPU",
      outputSize: "8K",
      sceneStyle: "奶油原木",
      unifyLight: true,
    });
  });

  it("AC-3 白底处理没有场景风格，落库为 null", () => {
    const draft = buildTaskDraft(
      {
        purpose: "white",
        assetIds: [{ role: "white", assetId: "asset-white" }],
        ratio: "1:1",
        material: "棉麻",
        outputSize: "4K",
        unifyLight: false,
      },
      [white],
    );

    expect(draft.sceneStyle).toBeNull();
    expect(draft).toMatchObject({ ratio: "1:1", material: "棉麻", outputSize: "4K", unifyLight: false });
  });

  it("AC-3 贴图合成没选场景风格时落库为 null，而不是空字符串", () => {
    const draft = buildTaskDraft({ ...composeInput, sceneStyle: undefined }, [motif, scene]);
    expect(draft.sceneStyle).toBeNull();
  });
});
