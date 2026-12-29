import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  composeLongImage,
  LONG_IMAGE_MAX_HEIGHT,
  LONG_IMAGE_MAX_SOURCES,
  LONG_IMAGE_MAX_WIDTH,
  LONG_IMAGE_TOO_FEW,
  longImageLayoutOf,
} from "./long-image";

/**
 * 一张纯色 PNG。长图只看「哪一段来自哪张」，所以用颜色区分来源就够了，
 * 不需要纹理；纯色图压缩后也很小，用例跑得快。
 */
async function solidImage(width: number, height: number, rgb: [number, number, number]): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } },
  })
    .png()
    .toBuffer();
}

async function pixelAt(bytes: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
}

describe("longImageLayoutOf", () => {
  it("统一宽度取来源里最窄的一张，每张按原比例缩放", () => {
    const layout = longImageLayoutOf([
      { width: 4096, height: 3072 },
      { width: 2048, height: 1536 },
    ]);

    expect(layout.width).toBe(2048);
    expect(layout.heights).toEqual([1536, 1536]);
    expect(layout.outputWidth).toBe(2048);
    expect(layout.outputHeight).toBe(3072);
    expect(layout.dropped).toBe(0);
  });

  it("统一宽度不超过上限", () => {
    const layout = longImageLayoutOf([
      { width: 4096, height: 4096 },
      { width: 4096, height: 4096 },
    ]);

    expect(layout.width).toBe(LONG_IMAGE_MAX_WIDTH);
    expect(layout.heights).toEqual([LONG_IMAGE_MAX_WIDTH, LONG_IMAGE_MAX_WIDTH]);
  });

  it("超过上限张数时只取前几张，并报出截断张数", () => {
    const sources = Array.from({ length: LONG_IMAGE_MAX_SOURCES + 1 }, () => ({
      width: 100,
      height: 100,
    }));
    const layout = longImageLayoutOf(sources);

    expect(layout.heights).toHaveLength(LONG_IMAGE_MAX_SOURCES);
    expect(layout.outputHeight).toBe(LONG_IMAGE_MAX_SOURCES * 100);
    expect(layout.dropped).toBe(1);
  });

  it("来源不足两张时报业务子码", () => {
    for (const sources of [[], [{ width: 100, height: 100 }]]) {
      expect(() => longImageLayoutOf(sources)).toThrowError(
        expect.objectContaining({ details: { code: LONG_IMAGE_TOO_FEW } }),
      );
    }
  });

  it("总高超过上限时整张等比压缩，成品高度恰为上限", () => {
    const layout = longImageLayoutOf([
      { width: 2048, height: 15000 },
      { width: 2048, height: 15000 },
    ]);

    expect(layout.heights).toEqual([15000, 15000]);
    expect(layout.outputHeight).toBe(LONG_IMAGE_MAX_HEIGHT);
    // 30000 → 20000 是 2/3，宽度同比例缩到 2048 * 2/3。
    expect(layout.outputWidth).toBe(Math.round((2048 * LONG_IMAGE_MAX_HEIGHT) / 30000));
  });
});

describe("composeLongImage", () => {
  it("按 attempt 顺序竖向拼接，成品尺寸与版式一致", async () => {
    const composed = await composeLongImage([
      { bytes: await solidImage(100, 50, [255, 0, 0]), width: 100, height: 50 },
      { bytes: await solidImage(100, 50, [0, 0, 255]), width: 100, height: 50 },
    ]);

    expect(composed.width).toBe(100);
    expect(composed.height).toBe(100);
    // 第一张在上半、第二张在下半，接缝处不留白。
    expect(await pixelAt(composed.bytes, 50, 25)).toEqual([255, 0, 0]);
    expect(await pixelAt(composed.bytes, 50, 49)).toEqual([255, 0, 0]);
    expect(await pixelAt(composed.bytes, 50, 50)).toEqual([0, 0, 255]);
    expect(await pixelAt(composed.bytes, 50, 75)).toEqual([0, 0, 255]);
  });

  it("来源宽度不同时先统一到最窄的一张再拼", async () => {
    const composed = await composeLongImage([
      { bytes: await solidImage(200, 100, [255, 0, 0]), width: 200, height: 100 },
      { bytes: await solidImage(100, 100, [0, 255, 0]), width: 100, height: 100 },
    ]);

    expect(composed.width).toBe(100);
    expect(composed.height).toBe(150);
    expect(await pixelAt(composed.bytes, 0, 0)).toEqual([255, 0, 0]);
    expect(await pixelAt(composed.bytes, 99, 149)).toEqual([0, 255, 0]);
  });
});
