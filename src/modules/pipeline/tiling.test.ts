import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { FOLD_BAND_RATIO, foldBandOf, foldHorizontal, foldVertical, makeTileable } from "./tiling";
import type { PixelGrid } from "./tiling";

/**
 * 一张左右两缘颜色差得很开的图：左半黑、右半白。
 * 不折的话首末列差 255，折过之后必须逐像素相同，用例才有区分度。
 */
async function splitImage(width: number, height: number): Promise<Buffer> {
  const columns = Buffer.alloc(width * height * 3);
  for (let x = 0; x < width; x += 1) {
    const value = x < width / 2 ? 0 : 255;
    for (let y = 0; y < height; y += 1) {
      const offset = (y * width + x) * 3;
      columns[offset] = value;
      columns[offset + 1] = value;
      columns[offset + 2] = value;
    }
  }
  return sharp(columns, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

async function pixelsOf(bytes: Buffer): Promise<PixelGrid> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, channels: info.channels, data };
}

function columnOf(grid: PixelGrid, x: number): number[] {
  const values: number[] = [];
  for (let y = 0; y < grid.height; y += 1) {
    for (let channel = 0; channel < grid.channels; channel += 1) {
      values.push(grid.data[(y * grid.width + x) * grid.channels + channel]);
    }
  }
  return values;
}

function rowOf(grid: PixelGrid, y: number): number[] {
  const values: number[] = [];
  for (let x = 0; x < grid.width; x += 1) {
    for (let channel = 0; channel < grid.channels; channel += 1) {
      values.push(grid.data[(y * grid.width + x) * grid.channels + channel]);
    }
  }
  return values;
}

/** 单通道网格：按坐标算灰度，省得每个用例自己铺一遍像素。 */
function gridOf(width: number, height: number, pixel: (x: number, y: number) => number): PixelGrid {
  const data = Buffer.alloc(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data[y * width + x] = pixel(x, y);
    }
  }
  return { width, height, channels: 1, data };
}

describe("折叠带的宽度", () => {
  it("按 4% 取，且至少 1 列、不超过半幅", () => {
    expect(foldBandOf(1000)).toBe(Math.round(1000 * FOLD_BAND_RATIO));
    expect(foldBandOf(10)).toBe(1);
    expect(foldBandOf(2)).toBe(1);
    expect(foldBandOf(0)).toBe(1);
  });
});

describe("像素折叠", () => {
  it("左右折叠后第 0 列与末列逐像素相同", () => {
    const width = 40;
    const height = 6;
    const grid = gridOf(width, height, (x) => x * 6);

    foldHorizontal(grid, foldBandOf(width));

    expect(columnOf(grid, 0)).toEqual(columnOf(grid, width - 1));
  });

  it("上下折叠后第 0 行与末行逐像素相同", () => {
    const width = 6;
    const height = 40;
    const grid = gridOf(width, height, (_x, y) => y * 6);

    foldVertical(grid, foldBandOf(height));

    expect(rowOf(grid, 0)).toEqual(rowOf(grid, height - 1));
  });

  it("折叠只动边缘那条窄带，带以外一个像素都不改", () => {
    const width = 50;
    const height = 20;
    const original = Buffer.alloc(width * height * 3);
    for (let index = 0; index < original.length; index += 1) {
      original[index] = (index * 7) % 256;
    }
    const grid: PixelGrid = { width, height, channels: 3, data: Buffer.from(original) };
    const band = foldBandOf(width);

    foldHorizontal(grid, band);

    for (let y = 0; y < height; y += 1) {
      for (let x = band; x < width; x += 1) {
        const offset = (y * width + x) * 3;
        expect(grid.data.subarray(offset, offset + 3)).toEqual(
          original.subarray(offset, offset + 3),
        );
      }
    }
  });
});

describe("四方连续的可平铺成品", () => {
  it("AC-1073-1 折过的成品首末列、首末行逐像素相同，平铺到 3×3 也不断花", async () => {
    const source = await splitImage(200, 120);

    const tiled = await makeTileable({ bytes: source, mimeType: "image/png", width: 200, height: 120 });
    const grid = await pixelsOf(tiled.bytes);

    expect(columnOf(grid, 0)).toEqual(columnOf(grid, grid.width - 1));
    expect(rowOf(grid, 0)).toEqual(rowOf(grid, grid.height - 1));
  });

  it("AC-1073-1 成品尺寸与上游给的一致，编码成无损 PNG", async () => {
    const source = await splitImage(120, 80);

    const tiled = await makeTileable({ bytes: source, mimeType: "image/jpeg", width: 120, height: 80 });

    expect(tiled.mimeType).toBe("image/png");
    expect([tiled.width, tiled.height]).toEqual([120, 80]);
    const grid = await pixelsOf(tiled.bytes);
    expect([grid.width, grid.height]).toEqual([120, 80]);
  });

  it("AC-1073-1 折叠前首末列差得很开，折叠后才接得上（用例本身有区分度）", async () => {
    const source = await splitImage(200, 120);
    const before = await pixelsOf(source);

    expect(columnOf(before, 0)).not.toEqual(columnOf(before, before.width - 1));

    const after = await pixelsOf(
      (await makeTileable({ bytes: source, mimeType: "image/png", width: 200, height: 120 })).bytes,
    );
    expect(columnOf(after, 0)).toEqual(columnOf(after, after.width - 1));
  });
});
