import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { StageError } from "@/lib/job-failure";
import { IMAGE_ERROR_CODES } from "@/modules/image-generation/adapters/types";
import type {
  GenerateImageInput,
  GeneratedImage,
  ImageGenerator,
} from "@/modules/image-generation/adapters/types";
import { createStageHandlers, type PipelineAssets, type StageContext } from "./handlers";
import { stagePlanOf } from "./plan";
import type { PipelineTaskSnapshot } from "./store";

/**
 * 出图器解析结果不能跨执行缓存。
 *
 * 触发场景（评审阻断项）：进程启动后第一次执行时网关还没配，`resolveImageGenerator` 抛
 * `GATEWAY_NOT_CONFIGURED`。若把这次失败的解析结果留在进程里，用户在设置页配好网关并重试，
 * 仍会被同一个失败结果挡住，直到进程重启；解析成功时也会把地址与密钥钉死，
 * 违反 docs/prd/07-settings.md「改网关取最近更新的那条生效」。
 */
async function pngBytes(): Promise<Buffer> {
  return sharp({
    create: { width: 32, height: 32, channels: 3, background: { r: 200, g: 120, b: 80 } },
  })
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
    state: { assets: source, image: null },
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

describe("出图器解析结果不跨执行缓存", () => {
  it("AC-04-6 首次因网关未配置失败，配好网关后重试能成功出图", async () => {
    const source = await assets();
    const generator = fakeGenerator();
    let resolved = 0;
    const getGenerator = vi.fn(async () => {
      resolved += 1;
      if (resolved === 1) {
        throw new StageError(
          IMAGE_ERROR_CODES.gatewayNotConfigured,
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
