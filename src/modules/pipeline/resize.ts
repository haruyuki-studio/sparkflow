/**
 * 成品落盘前的画布换算（F-03）：按档位目标像素等比缩放，宽高各自取整。
 *
 * 上游单边上限 4096，8K 档位要 8192 长边，超出的那部分靠上采样补齐。
 * 只补像素、不增加细节：比例一致时直接套用目标像素；比例不一致时不裁剪也不留白，
 * 按「装进目标画布」的最大等比尺寸缩，多出来的边由调用方决定怎么处理。
 */

/** 一组像素尺寸。 */
export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 两个比例算不算同一个。宽高取整后的余量（如 8192/3072 与 4096/1536）远小于这个阈值，
 * 而真正不同的比例（4:3 与 16:9）差值都在 0.01 以上。
 */
const RATIO_EPSILON = 1e-6;

/**
 * 源图 → 目标画布要缩放到哪组像素。
 *
 * 比例一致返回目标值本身（不因取整留 1 像素缝）；比例不一致按较小的缩放比等比缩，
 * 保证两个方向都不超出目标画布；源尺寸不合法时退回目标值，让上游像素不被 0 除。
 */
export function resizePlanOf(source: ImageSize, target: ImageSize): ImageSize {
  if (!(source.width > 0) || !(source.height > 0)) {
    return { width: target.width, height: target.height };
  }

  const sourceRatio = source.width / source.height;
  const targetRatio = target.width / target.height;
  if (Math.abs(sourceRatio - targetRatio) <= RATIO_EPSILON) {
    return { width: target.width, height: target.height };
  }

  const scale = Math.min(target.width / source.width, target.height / source.height);
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}
