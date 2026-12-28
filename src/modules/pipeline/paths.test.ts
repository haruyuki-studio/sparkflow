import { describe, expect, it } from "vitest";
import { TASK_PURPOSE_SLOTS, type TaskPurpose } from "@/modules/task/schema";
import {
  assetsLineOf,
  outputSpecOf,
  pixelSizeOf,
  promptParamsOf,
  purposePathOf,
  PURPOSE_PATHS,
} from "./paths";

const PURPOSES: readonly TaskPurpose[] = ["compose", "white", "seamless", "scene"];

/** 一条参数的典型值：8K、4:3、TPU，与向导默认一致（docs/design/workbench.md §8.7）。 */
function paramsOf(purpose: TaskPurpose) {
  return promptParamsOf({
    purpose,
    ratio: "4:3",
    material: "TPU",
    outputSize: "8K",
    sceneStyle: purpose === "compose" || purpose === "scene" ? "奶油原木" : null,
    unifyLight: true,
  });
}

describe("四条用途的输入素材组合", () => {
  it("AC-1073-2 每条用途的输入组合就是任务模块登记的槽位，不另立一份", () => {
    for (const purpose of PURPOSES) {
      expect(PURPOSE_PATHS[purpose].inputs).toEqual(TASK_PURPOSE_SLOTS[purpose]);
    }
  });

  it("AC-1073-2 贴图合成要图案源图 + 场景底图，白底处理要白底底图，四方连续与生成场景只要图案源图", () => {
    expect(PURPOSE_PATHS.compose.inputs).toEqual(["motif", "scene"]);
    expect(PURPOSE_PATHS.white.inputs).toEqual(["white"]);
    expect(PURPOSE_PATHS.seamless.inputs).toEqual(["motif"]);
    expect(PURPOSE_PATHS.scene.inputs).toEqual(["motif"]);
  });

  it("AC-1073-2 主素材是组合里的第一项：贴图合成拿图案源图当原图", () => {
    expect(PURPOSE_PATHS.compose.inputs[0]).toBe("motif");
    expect(PURPOSE_PATHS.white.inputs[0]).toBe("white");
  });
});

describe("四条用途的提示词拼装", () => {
  it("AC-1073-2 贴图合成写清图案跟场景的透视贴合，并带上场景风格", () => {
    const prompt = PURPOSE_PATHS.compose.prompt(paramsOf("compose"));

    expect(prompt).toContain("把图案源图贴到场景底图上");
    expect(prompt).toContain("场景风格：奶油原木");
  });

  it("AC-1073-2 白底处理写清抹除与转纯白，不带场景风格", () => {
    const prompt = PURPOSE_PATHS.white.prompt(paramsOf("white"));

    expect(prompt).toContain("转成纯白底");
    expect(prompt).toContain("保留织物纹理");
    expect(prompt).not.toContain("场景风格");
  });

  it("AC-1073-2 四方连续写清四边对花与跨边界续接", () => {
    const prompt = PURPOSE_PATHS.seamless.prompt(paramsOf("seamless"));

    expect(prompt).toContain("四边对花");
    expect(prompt).toContain("跨边界续接");
  });

  it("AC-1073-2 生成场景写清按风格生成承载图案的场景图", () => {
    const prompt = PURPOSE_PATHS.scene.prompt(paramsOf("scene"));

    expect(prompt).toContain("承载图案的场景图");
    expect(prompt).toContain("场景风格：奶油原木");
  });

  it("AC-1073-2 四条用途的成品规格都按任务参数写，不各写一套", () => {
    for (const purpose of PURPOSES) {
      expect(PURPOSE_PATHS[purpose].prompt(paramsOf(purpose))).toContain(
        "成品规格：比例 4:3，4096x3072 像素，材质质感 TPU",
      );
    }
  });

  it("AC-1073-2 参数缺位时写「上游默认」，不拼出半句话", () => {
    const prompt = PURPOSE_PATHS.white.prompt(
      promptParamsOf({ purpose: "white", ratio: null, material: null, outputSize: null }),
    );

    expect(prompt).toContain("比例 上游默认，上游默认尺寸，材质质感 按素材本身的质感");
  });

  it("AC-1073-2 素材那一行按槽位顺序点名类型", () => {
    expect(assetsLineOf(PURPOSE_PATHS.compose.inputs)).toBe("素材：图案源图 + 场景底图");
    expect(assetsLineOf(PURPOSE_PATHS.seamless.inputs)).toBe("素材：图案源图");
  });

  it("AC-1073-2 未登记的用途报参数错，不回退到默认用途", () => {
    expect(() => purposePathOf("poster")).toThrowError(/未知的任务用途/);
  });
});

describe("四条用途的参数映射与输出规格", () => {
  it("AC-1073-1 8K 取满上游单边上限 4096，短边按比例算出并落在 32 的倍数上", () => {
    expect(pixelSizeOf("4:3", "8K")).toBe("4096x3072");
    expect(pixelSizeOf("3:4", "8K")).toBe("3072x4096");
    expect(pixelSizeOf("1:1", "8K")).toBe("4096x4096");
  });

  it("AC-1073-1 4K / 2K 与 8K 拉开档位差距", () => {
    expect(pixelSizeOf("4:3", "4K")).toBe("3072x2304");
    expect(pixelSizeOf("4:3", "2K")).toBe("2048x1536");
    expect(pixelSizeOf("3:4", "2K")).toBe("1536x2048");
  });

  it("AC-1073-1 比例或档位没登记时交给上游默认，不猜尺寸", () => {
    expect(pixelSizeOf("16:9", "8K")).toBeNull();
    expect(pixelSizeOf("4:3", "12K")).toBeNull();
  });

  it("AC-1073-1 输出规格把比例、尺寸与材质一并交出来", () => {
    const spec = outputSpecOf({ ratio: "3:4", material: "复合布", outputSize: "2K" });

    expect(spec).toEqual({
      ratio: "3:4",
      outputSize: "2K",
      material: "复合布",
      size: "1536x2048",
    });
  });

  it("AC-1073-1 输出尺寸直接写像素时按原样转发", () => {
    const spec = outputSpecOf({ ratio: "4:3", material: "TPU", outputSize: "1024x1024" });

    expect(spec.size).toBe("1024x1024");
  });

  it("AC-1073-1 参数为空时不给尺寸，也不把空字符串当成取值", () => {
    const spec = outputSpecOf({ ratio: null, material: null, outputSize: null });

    expect(spec).toEqual({
      ratio: "",
      outputSize: "",
      material: "",
      size: null,
    });
  });
});
