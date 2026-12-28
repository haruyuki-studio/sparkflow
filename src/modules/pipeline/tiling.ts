/**
 * 四方连续的平铺处理（docs/prd/04-pipeline.md「四方连续」的四段、docs/design/workbench.md §8.4）。
 *
 * 上游按提示词出的图，边缘不会正好接上。这里把左右两缘、上下两缘折成可平铺的结构：
 * 取对侧一条窄带镜像铺到这一侧，最外侧那一列于是变成对侧最外列的复制，
 * 首末列逐像素相同、首末行逐像素相同，按 3×3 平铺时接缝处不会断花。
 * 带内的权重线性过渡，折过的地方不会出现硬边；带以外一个像素都不动。
 *
 * 这里只保证「确实接得上」这个事实，落差多大、要不要落盘由接缝自检与五项自检判定，
 * 本文件不重复实现判定阈值。
 */
import sharp from "sharp";

/** 折叠带的宽度占比：4% 够盖住接缝，又不至于把内容折得认不出来。 */
export const FOLD_BAND_RATIO = 0.04;

/** 解码后的像素网格：`raw` 通道按行优先排列。 */
export interface PixelGrid {
  width: number;
  height: number;
  channels: number;
  data: Buffer;
}

/** 折叠带的像素宽度：至少 1 列，且不超过半幅。 */
export function foldBandOf(edge: number): number {
  return Math.max(1, Math.min(Math.floor(edge / 2), Math.round(edge * FOLD_BAND_RATIO)));
}

/**
 * 左右两缘折叠：改左侧窄带，让第 0 列与第 W-1 列逐像素相同。
 *
 * 第 x 列（x < band）按权重 `1 - x / band` 混向镜像的第 `W-1-x` 列：
 * x = 0 时权重是 1，第 0 列直接取到第 W-1 列；到第 band 列权重归零，接回原图。
 */
export function foldHorizontal(grid: PixelGrid, band: number): void {
  const { width, height, channels, data } = grid;
  const folded = Math.min(band, foldBandOf(width));

  for (let x = 0; x < folded; x += 1) {
    const weight = 1 - x / folded;
    for (let y = 0; y < height; y += 1) {
      const target = (y * width + x) * channels;
      const mirror = (y * width + (width - 1 - x)) * channels;
      for (let channel = 0; channel < channels; channel += 1) {
        data[target + channel] = Math.round(
          data[target + channel] * (1 - weight) + data[mirror + channel] * weight,
        );
      }
    }
  }
}

/** 上下两缘折叠：改上侧窄带，让第 0 行与第 H-1 行逐像素相同。 */
export function foldVertical(grid: PixelGrid, band: number): void {
  const { width, height, channels, data } = grid;
  const folded = Math.min(band, foldBandOf(height));

  for (let y = 0; y < folded; y += 1) {
    const weight = 1 - y / folded;
    for (let x = 0; x < width; x += 1) {
      const target = (y * width + x) * channels;
      const mirror = ((height - 1 - y) * width + x) * channels;
      for (let channel = 0; channel < channels; channel += 1) {
        data[target + channel] = Math.round(
          data[target + channel] * (1 - weight) + data[mirror + channel] * weight,
        );
      }
    }
  }
}

/**
 * 一张成品图。与 `handlers.ts` 的 `StageImage` 同形，两个文件互不 import，
 * 免得处理器与平铺处理成环。
 */
export interface TiledImage {
  bytes: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
}

/**
 * 把上游出的一张图折成可平铺图。
 *
 * 先折行、再折列：折行只动行，折列时镜像的两列带着同样的折行结果，
 * 所以「首末列相同」与「首末行相同」能同时成立。
 * 像素原样往返（`raw` 进 `raw` 出），不缩放，成品尺寸与上游给的一致；
 * 输出固定 PNG（无损），折出来的首末列不会在编码时又被揉散。
 */
export async function makeTileable(image: TiledImage): Promise<TiledImage> {
  const { data, info } = await sharp(image.bytes)
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const grid: PixelGrid = {
    width: info.width,
    height: info.height,
    channels: info.channels,
    data,
  };

  foldVertical(grid, foldBandOf(info.height));
  foldHorizontal(grid, foldBandOf(info.width));

  const bytes = await sharp(grid.data, {
    raw: { width: grid.width, height: grid.height, channels: info.channels },
  })
    .png()
    .toBuffer();

  return { bytes, mimeType: "image/png", width: grid.width, height: grid.height };
}
