import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { StageError } from "@/lib/job-failure";
import { UPSTREAM_ERROR_CODES } from "@/modules/gateway/errors";
import type {
  GenerateImageInput,
  GeneratedImage,
  ImageGenerator,
} from "@/modules/gateway/image-types";
import {
  buildStagePrompt,
  createStageHandlers,
  type AssetImage,
  type PipelineAssets,
  type PipelineState,
  type StageContext,
  type StageImage,
  type StageOutcome,
} from "./handlers";
import { stagePlanOf } from "./plan";
import type { PipelineTaskSnapshot } from "./store";

import { MockImageGenerator } from "@/modules/gateway/mock";
import { MOCK_SCRIPT_HINTS } from "@/modules/gateway/mock-script";
import { TASK_PURPOSE_SLOTS, type TaskPurpose } from "@/modules/task/schema";
import { measureSeamOf } from "@/modules/validation/service";

/**
 * 读素材段要真读一份素材：素材 service 走磁盘与数据库，单测里换成现画的 32×32 PNG，
 * 这样「组合里缺哪一份」由本模块自己判定，不会被磁盘或数据库的错误提前拦住。
 */
vi.mock("@/modules/asset/service", () => ({
  getAsset: async (id: string) => ({ id, name: "图案源图", mimeType: "image/png" }),
  readAssetFile: async () => {
    const sharpModule = await import("sharp");
    const bytes = await sharpModule
      .default({
        create: { width: 32, height: 32, channels: 3, background: { r: 10, g: 20, b: 30 } },
      })
      .png()
      .toBuffer();
    return { bytes };
  },
}));
async function pngBytes(): Promise<Buffer> {
  return sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 200, g: 120, b: 80 } },
  })
    .png()
    .toBuffer();
}

/** 一张右缘压了亮带的 64×64 PNG：首末列色差远大于相邻列，落差远高于阈值。 */
async function brokenSeamPng(): Promise<Buffer> {
  const width = 64;
  const height = 64;
  const band = 8;
  const base = await sharp({
    create: { width, height, channels: 3, background: { r: 40, g: 90, b: 140 } },
  })
    .png()
    .toBuffer();
  return sharp(base)
    .composite([
      {
        input: Buffer.alloc(band * height * 3, 0xff),
        raw: { width: band, height, channels: 3 },
        left: width - band,
        top: 0,
      },
    ])
    .png()
    .toBuffer();
}

function composeTask(): PipelineTaskSnapshot {
  return {
    id: "task-1",
    title: "桌布贴图",
    purpose: "compose",
    ratio: "4:3",
    material: "亚麻",
    outputSize: "1024x1024",
    sceneStyle: null,
    category: "桌布",
    surface: null,
    unifyLight: true,
    assetIds: { motif: "asset-1" },
  };
}

async function assets(): Promise<PipelineAssets> {
  const bytes = await pngBytes();
  const motif = {
    assetId: "asset-1",
    role: "motif",
    label: "图案源图",
    bytes,
    mimeType: "image/png",
    width: 32,
    height: 32,
  };
  return { byRole: { motif }, primary: motif };
}

function contextWith(source: PipelineAssets): StageContext {
  return {
    task: composeTask(),
    run: { id: "run-1", attempt: 1 },
    stage: stagePlanOf("compose")[1],
    state: { assets: source, image: null, preFoldImage: null, seam: null },
  };
}

function fakeGenerator(): ImageGenerator {
  const generated: GeneratedImage = {
    bytes: Buffer.from("generated"),
    mimeType: "image/png",
    width: 1024,
    height: 1024,
  };
  return { generate: async () => [generated] };
}

/**
 * 出图器解析结果不能跨执行缓存。
 *
 * 触发场景（评审阻断项）：进程启动后第一次执行时网关还没配，`resolveImageGenerator` 抛
 * `GATEWAY_NOT_CONFIGURED`。若把这次失败的解析结果留在进程里，用户在设置页配好网关并重试，
 * 仍会被同一个失败结果挡住，直到进程重启；解析成功时也会把地址与密钥钉死，
 * 违反 docs/prd/07-settings.md「改网关取最近更新的那条生效」。
 */
describe("出图器解析结果不跨执行缓存", () => {
  it("AC-04-6 首次因网关未配置失败，配好网关后重试能成功出图", async () => {
    const source = await assets();
    const generator = fakeGenerator();
    let resolved = 0;
    const getGenerator = vi.fn(async () => {
      resolved += 1;
      if (resolved === 1) {
        throw new StageError(
          UPSTREAM_ERROR_CODES.gatewayNotConfigured,
          "还没有配置图片生成网关，请到设置页填写 magpie 网关地址与密钥",
        );
      }
      return generator;
    });

    const handlers = createStageHandlers({ getGenerator });

    await expect(handlers.compose(contextWith(source))).rejects.toThrowError(/设置页/);

    const outcome = await handlers.compose(contextWith(source));

    expect(outcome.image?.bytes).toEqual(Buffer.from("generated"));
    // 关键断言：第二次真的重新解析了出图器，而不是复用第一次的失败结果。
    expect(getGenerator).toHaveBeenCalledTimes(2);
  });

  it("AC-04-6 同一段每用一次就重新解析，网关改动下一次执行即生效", async () => {
    const source = await assets();
    const getGenerator = vi.fn(async () => fakeGenerator());
    const handlers = createStageHandlers({ getGenerator });

    await handlers.compose(contextWith(source));
    await handlers.compose(contextWith(source));

    expect(getGenerator).toHaveBeenCalledTimes(2);
  });

  it("AC-04-6 超时信号透传给上游出图请求", async () => {
    const source = await assets();
    const generate = vi.fn(
      async (_input: GenerateImageInput, _options?: { signal?: AbortSignal }) => [
        { bytes: Buffer.from("generated"), mimeType: "image/png", width: 1, height: 1 },
      ],
    );
    const handlers = createStageHandlers({ getGenerator: async () => ({ generate }) });
    const controller = new AbortController();

    await handlers.compose({ ...contextWith(source), signal: controller.signal });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]?.[1]).toEqual({ signal: controller.signal });
  });
});

const PURPOSE_ASSET_LABELS = {
  motif: "图案源图",
  scene: "场景底图",
  white: "白底底图",
} as const;

/** 每条用途在自己的中间段里该写清的加工要求：四条路径的差异都落在这一句上。 */
const PURPOSE_REQUIREMENT: Record<TaskPurpose, string> = {
  compose: "把图案源图贴到场景底图上",
  white: "转成纯白底",
  seamless: "四边对花",
  scene: "承载图案的场景图",
};

/** 四条用途各出几次图：贴图合成与四方连续各出一次，白底处理与生成场景各出两次。 */
const PURPOSE_GENERATIONS: Record<TaskPurpose, number> = {
  compose: 1,
  white: 2,
  seamless: 1,
  scene: 2,
};

function assetsOf(purpose: TaskPurpose, bytes: Buffer): PipelineAssets {
  const byRole: Record<string, AssetImage> = {};
  for (const role of TASK_PURPOSE_SLOTS[purpose]) {
    byRole[role] = {
      assetId: `asset-${role}`,
      role,
      label: PURPOSE_ASSET_LABELS[role],
      bytes,
      mimeType: "image/png",
      width: 32,
      height: 32,
    };
  }
  return { byRole, primary: byRole[TASK_PURPOSE_SLOTS[purpose][0]] };
}

function taskOf(purpose: TaskPurpose): PipelineTaskSnapshot {
  const assetIds: Record<string, string> = {};
  for (const role of TASK_PURPOSE_SLOTS[purpose]) {
    assetIds[role] = `asset-${role}`;
  }
  return {
    id: `task-${purpose}`,
    title: "四条用途",
    purpose,
    ratio: "4:3",
    material: "TPU",
    outputSize: "8K",
    sceneStyle: purpose === "compose" || purpose === "scene" ? "奶油原木" : null,
    category: "餐桌垫",
    surface: purpose === "compose" || purpose === "scene" ? "书桌" : null,
    unifyLight: true,
    assetIds,
  };
}

describe("四条用途各跑一次（mock 出图器）", () => {
  it.each(["compose", "white", "seamless", "scene"] as const)(
    "AC-1073-1 %s 跑完四段，成品按 8K / 4:3 映射成 4096×3072",
    async (purpose) => {
      const source = await pngBytes();
      const prompts: string[] = [];
      const realGenerator = new MockImageGenerator();
      const generator: ImageGenerator = {
        generate: async (input) => {
          prompts.push(input.prompt);
          return realGenerator.generate(input);
        },
      };
      const tileable = vi.fn(async (image: StageImage) => ({
        ...image,
        bytes: Buffer.from("tiled"),
        mimeType: "image/png",
      }));
      const handlers = createStageHandlers({
        loadAssets: async () => assetsOf(purpose, source),
        getGenerator: async () => generator,
        makeTileable: tileable,
      });

      const task = taskOf(purpose);
      let state: PipelineState = { assets: null, image: null, preFoldImage: null, seam: null };
      for (const stage of stagePlanOf(purpose)) {
        const outcome = await handlers[stage.key]({
          task,
          run: { id: "run-1", attempt: 1 },
          stage,
          state,
        });
        state = {
          assets: outcome.assets ?? state.assets,
          image: outcome.image ?? state.image,
          preFoldImage: outcome.preFoldImage ?? state.preFoldImage,
          seam: outcome.seam ?? state.seam,
        };
      }

      expect([state.image?.width, state.image?.height]).toEqual([4096, 3072]);
      expect(prompts).toHaveLength(PURPOSE_GENERATIONS[purpose]);
      expect(prompts[0]).toContain(PURPOSE_REQUIREMENT[purpose]);
      expect(prompts[0]).toContain("成品规格：比例 4:3，4096x3072 像素，材质质感 TPU");
      expect(prompts[0]).toContain(
        `素材：${TASK_PURPOSE_SLOTS[purpose]
          .map((role) => PURPOSE_ASSET_LABELS[role])
          .join(" + ")}`,
      );

      if (purpose === "seamless") {
        // 只有四方连续在出图之后折首末列，成品才是真的能平铺的图
        expect(tileable).toHaveBeenCalledTimes(1);
        expect(tileable.mock.calls[0][0]).toMatchObject({ width: 4096, height: 3072 });
        expect(state.image?.bytes.toString()).toBe("tiled");
      } else {
        expect(tileable).not.toHaveBeenCalled();
      }
    },
  );
});

describe("接缝落差量的是折边前的原始输出（MKACG-1089）", () => {
  /** 四方连续任务：材质里带断花标记时 mock 就在右缘压一条亮带，落差远高于阈值。 */
  function seamlessTask(material: string): PipelineTaskSnapshot {
    return { ...taskOf("seamless"), material, outputSize: "1024x1024" };
  }

  /** 跑完一条四方连续，返回最终状态与每段的产出。 */
  async function runSeamless(material: string): Promise<{
    state: PipelineState;
    outcomes: StageOutcome[];
  }> {
    const source = await pngBytes();
    const handlers = createStageHandlers({
      loadAssets: async () => assetsOf("seamless", source),
      getGenerator: async () => new MockImageGenerator(),
    });
    const task = seamlessTask(material);
    let state: PipelineState = { assets: null, image: null, preFoldImage: null, seam: null };
    const outcomes: StageOutcome[] = [];

    for (const stage of stagePlanOf("seamless")) {
      const outcome = await handlers[stage.key]({
        task,
        run: { id: "run-1", attempt: 1 },
        stage,
        state,
      });
      outcomes.push(outcome);
      state = {
        assets: outcome.assets ?? state.assets,
        image: outcome.image ?? state.image,
        preFoldImage: outcome.preFoldImage ?? state.preFoldImage,
        seam: outcome.seam ?? state.seam,
      };
    }

    return { state, outcomes };
  }

  it("AC-1089-1 断花的原始输出：seamcheck 量出 ≥ 1.3，日志写清数值与结论", async () => {
    const { state, outcomes } = await runSeamless(`TPU ${MOCK_SCRIPT_HINTS.brokenSeam}`);
    const seamcheck = outcomes[2];

    expect(seamcheck.seam?.ratio).toBeGreaterThanOrEqual(1.3);
    expect(seamcheck.seam?.passed).toBe(false);
    expect(seamcheck.log).toContain("原始输出接缝落差");
    expect(seamcheck.log).toContain("未通过");
    // 判定阶段直接落库这一份，不再重算
    expect(state.seam).toBe(seamcheck.seam);
  });

  it("AC-1089-2 折过的成品图首末列一致、落差为 0，证明量的是折边前那张", async () => {
    const { state } = await runSeamless(`TPU ${MOCK_SCRIPT_HINTS.brokenSeam}`);

    expect(state.preFoldImage).not.toBeNull();
    expect((await measureSeamOf(state.preFoldImage!.bytes)).ratio).toBeGreaterThanOrEqual(1.3);
    // 折过的图首末列逐像素相同：拿它量就永远判通过，所以必须量折边前那张
    expect((await measureSeamOf(state.image!.bytes)).ratio).toBe(0);
  });

  it("AC-1089-3 接得上的原始输出：落差在阈值以内，日志记通过", async () => {
    const { outcomes } = await runSeamless("TPU");

    expect(outcomes[2].seam?.ratio).toBe(0);
    expect(outcomes[2].seam?.passed).toBe(true);
    expect(outcomes[2].log).toContain("通过");
  });

  it("AC-1089-4 没有折边前的原图时退回当前这一版，不因为缺预检图就崩", async () => {
    const handlers = createStageHandlers({ getGenerator: async () => new MockImageGenerator() });
    const bytes = await brokenSeamPng();

    const outcome = await handlers.seamcheck({
      task: seamlessTask("TPU"),
      run: { id: "run-1", attempt: 1 },
      stage: stagePlanOf("seamless")[2],
      state: {
        assets: null,
        image: { bytes, mimeType: "image/png", width: 64, height: 64 },
        preFoldImage: null,
        seam: null,
      },
    });

    expect(outcome.seam?.passed).toBe(false);
  });

  it("AC-1089-5 这一版没有图时当场失败，说清没有可检查的图", async () => {
    const handlers = createStageHandlers({ getGenerator: async () => new MockImageGenerator() });

    await expect(
      handlers.seamcheck({
        task: seamlessTask("TPU"),
        run: { id: "run-1", attempt: 1 },
        stage: stagePlanOf("seamless")[2],
        state: { assets: null, image: null, preFoldImage: null, seam: null },
      }),
    ).rejects.toThrowError(/没有可检查的图片/);
  });
});

describe("四条用途的素材组合校验", () => {
  function contextOf(task: PipelineTaskSnapshot, purpose: TaskPurpose): StageContext {
    return {
      task,
      run: { id: "run-1", attempt: 1 },
      stage: stagePlanOf(purpose)[0],
      state: { assets: null, image: null, preFoldImage: null, seam: null },
    };
  }

  it("AC-1073-2 贴图合成缺场景底图时 read 段当场失败，并点名缺哪一份", async () => {
    const handlers = createStageHandlers({ getGenerator: async () => fakeGenerator() });

    await expect(
      handlers.read(
        contextOf({ ...taskOf("compose"), assetIds: { motif: "asset-motif" } }, "compose"),
      ),
    ).rejects.toThrowError(/还没有选择场景底图/);
  });

  it("AC-1073-2 组合里每一份都在时一次读完，主素材是图案源图", async () => {
    const handlers = createStageHandlers({ getGenerator: async () => fakeGenerator() });

    const outcome = await handlers.read(contextOf(taskOf("compose"), "compose"));

    expect(Object.keys(outcome.assets?.byRole ?? {})).toEqual(["motif", "scene"]);
    expect(outcome.assets?.primary.role).toBe("motif");
    expect(outcome.log).toContain("图案源图");
  });

  it("AC-1073-2 白底处理只要白底底图，多挂的素材一并读取备用", async () => {
    const handlers = createStageHandlers({ getGenerator: async () => fakeGenerator() });

    const outcome = await handlers.read(
      contextOf(
        { ...taskOf("white"), assetIds: { white: "asset-white", motif: "asset-motif" } },
        "white",
      ),
    );

    expect(Object.keys(outcome.assets?.byRole ?? {})).toEqual(["white", "motif"]);
    expect(outcome.assets?.primary.role).toBe("white");
  });

  it("AC-1073-2 白底处理缺白底底图时不拿图案源图顶替", async () => {
    const handlers = createStageHandlers({ getGenerator: async () => fakeGenerator() });

    await expect(
      handlers.read(
        contextOf({ ...taskOf("white"), assetIds: { motif: "asset-motif" } }, "white"),
      ),
    ).rejects.toThrowError(/还没有选择白底底图/);
  });
});

/**
 * 提示词的内容（F-05，MKACG-1095）。
 *
 * 提示词就是执行时交给上游的那一段文字，接口与面板回显的也是它：
 * 这里断言场景用途那一条说清了什么，以及成品规格行怎么随参数变。
 */
describe("四段的提示词内容（F-05）", () => {
  it("AC-F05-1 生成场景的提示词说清场景风格、承载图案与成品规格", () => {
    const prompt = buildStagePrompt(taskOf("scene"), stagePlanOf("scene")[1]);

    expect(prompt).toContain("按场景风格生成承载图案的场景图");
    expect(prompt).toContain("成品规格：");
    expect(prompt).toContain("场景风格：奶油原木");
    expect(prompt).toContain("任务：四条用途");
  });

  it("AC-F05-2 成品规格行随输出尺寸档位与任务参数变化", () => {
    const scene = stagePlanOf("scene")[1];
    const promptOf = (overrides: Partial<PipelineTaskSnapshot>) =>
      buildStagePrompt({ ...taskOf("scene"), ...overrides }, scene);

    // 8K 与 4K 请求上游的是同一档：上游单边上限 4096（`UPSTREAM_MAX_EDGE`），
    // 成品放大到 8192 发生在落盘之后，提示词只写上游认的像素（本单不改提示词内容）。
    expect(promptOf({ outputSize: "8K" })).toContain("成品规格：比例 4:3，4096x3072 像素");
    expect(promptOf({ outputSize: "4K" })).toContain("成品规格：比例 4:3，4096x3072 像素");
    // 2K 短一半，规格行跟着变。
    expect(promptOf({ outputSize: "2K" })).toContain("成品规格：比例 4:3，2048x1536 像素");
    // 比例与材质同样进规格行，并跟着任务的取值变。
    expect(promptOf({ ratio: "3:4" })).toContain("成品规格：比例 3:4，3072x4096 像素");
    expect(promptOf({ material: "亚麻" })).toContain("材质质感 亚麻");
  });
});
