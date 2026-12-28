/**
 * 成品图解码为像素：接缝落差按列算，所以只需要「每列的平均色」。
 *
 * 8K 成品图整幅解码要占上百 MB，这里先把宽度压到 `MAX_SEAM_COLUMNS` 再算——
 * 列均值对横向缩放不敏感，比值的判据不受影响。
 */
import sharp from "sharp";
import type { PixelGrid } from "./seam";

/** 参与判定的列数上限：够看出首末列与相邻列的差，又不把整幅 8K 图搬进内存。 */
export const MAX_SEAM_COLUMNS = 1600;

export async function decodePixelGrid(bytes: Uint8Array): Promise<PixelGrid> {
  const pipeline = sharp(bytes, { limitInputPixels: false }).removeAlpha();
  const meta = await sharp(bytes, { limitInputPixels: false }).metadata();
  const width = meta.width ?? 0;

  const scaled =
    width > MAX_SEAM_COLUMNS ? pipeline.resize({ width: MAX_SEAM_COLUMNS }) : pipeline;

  const { data, info } = await scaled.raw().toBuffer({ resolveWithObject: true });

  return {
    width: info.width,
    height: info.height,
    channels: info.channels,
    data,
  };
}
