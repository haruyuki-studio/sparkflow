/**
 * 商品长图：把同一任务的多张成品图竖向合成一张 PNG（`docs/prd/03-tasks.md` MUST 9）。
 *
 * 长图是成品图的纯派生产物：不落库、不建表，来源一变长图跟着变（MKACG-1090 的设计契约）。
 * 所以这里只有两件事：算出版式（纯函数，可单测）与按版式真的拼一遍（sharp）。
 *
 * 版式规则逐条对应验收标准，数值不在别处重复：
 * 统一宽度取来源里最窄的一张（上限 2048），每张等比缩放到这个宽度、间距 0、白底，
 * 总高超过 20000 时整张等比压缩。超过 9 张只取前 9 张，截断由调用方记日志。
 */
import sharp from "sharp";
import { AppError } from "@/lib/errors";

/** 参与合成的来源上限：再多也只是把内存峰值推高，不增加信息。 */
export const LONG_IMAGE_MAX_SOURCES = 9;

/** 统一宽度上限：与成品图缩略同一档，长图不必比原图更宽。 */
export const LONG_IMAGE_MAX_WIDTH = 2048;

/** 合成后的总高上限：再高就超出常见图片查看器与上传接口的接受范围。 */
export const LONG_IMAGE_MAX_HEIGHT = 20_000;

/** `?w=` 缩略的宽度上限，与 `/api/files/artifacts/[id]` 一致。 */
export const LONG_IMAGE_MAX_THUMB_WIDTH = 2048;

/** 来源不足两张时的业务子码（`error.details.code`）。 */
export const LONG_IMAGE_TOO_FEW = "LONG_IMAGE_TOO_FEW";

export const LONG_IMAGE_TOO_FEW_MESSAGE = "至少要两张成品图才能合成商品长图";

/** 来源不足两张：接口返回 409，界面据此把按钮置灰并给一行说明。 */
export function tooFewLongImageSources(): AppError {
  return new AppError("CONFLICT", LONG_IMAGE_TOO_FEW_MESSAGE, {
    details: { code: LONG_IMAGE_TOO_FEW },
  });
}

/** 一张来源图的实际像素：取自 `artifact.width/height`，落盘时按真图读出来的。 */
export interface LongImageSource {
  readonly width: number;
  readonly height: number;
}

/** 合成版式：每张缩放后的高度、统一宽度与成品尺寸。 */
export interface LongImageLayout {
  /** 每张来源缩放到统一宽度后的高度，顺序与来源一致（压缩前的值）。 */
  readonly heights: readonly number[];
  /** 统一宽度：来源里最窄的一张，且不超过 `LONG_IMAGE_MAX_WIDTH`。 */
  readonly width: number;
  /** 成品宽度：未触发总高上限时等于 `width`，触发后按比例变小。 */
  readonly outputWidth: number;
  /** 成品高度：未触发总高上限时是各张高度之和，触发后恰为 `LONG_IMAGE_MAX_HEIGHT`。 */
  readonly outputHeight: number;
  /** 被截断、没参与合成的张数。 */
  readonly dropped: number;
}

/**
 * 算版式。来源不足两张抛 `LONG_IMAGE_TOO_FEW`——长图的意义就是「多张」，一张不叫长图。
 */
export function longImageLayoutOf(sources: readonly LongImageSource[]): LongImageLayout {
  const used = sources.slice(0, LONG_IMAGE_MAX_SOURCES);
  if (used.length < 2) {
    throw tooFewLongImageSources();
  }

  const width = Math.min(
    LONG_IMAGE_MAX_WIDTH,
    ...used.map((source) => source.width),
  );
  const heights = used.map((source) =>
    Math.max(1, Math.round((source.height * width) / source.width)),
  );
  const stackedHeight = heights.reduce((sum, height) => sum + height, 0);
  const scaled = stackedHeight > LONG_IMAGE_MAX_HEIGHT;

  return {
    heights,
    width,
    outputWidth: scaled
      ? Math.max(1, Math.round((width * LONG_IMAGE_MAX_HEIGHT) / stackedHeight))
      : width,
    outputHeight: scaled ? LONG_IMAGE_MAX_HEIGHT : stackedHeight,
    dropped: sources.length - used.length,
  };
}

/** 一张来源图的字节与像素。 */
export interface LongImageInput extends LongImageSource {
  readonly bytes: Buffer;
}

/** 合成结果：PNG 字节与成品尺寸。 */
export interface LongImage {
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/**
 * 按版式把来源图竖向拼成一张 PNG。
 *
 * 每张先缩放到「统一宽度 × 版式算出的高度」：高度是按原比例取整的，缩放时显式给宽高
 * （`fit: "fill"`）才能保证拼接处既不重叠也不留缝，差的那不到一个像素由这里吸收。
 * 触发总高上限时整张再等比压一次——成品高度因此恰为 20000，与版式算出的值逐像素一致。
 */
export async function composeLongImage(sources: readonly LongImageInput[]): Promise<LongImage> {
  const layout = longImageLayoutOf(sources);
  const used = sources.slice(0, LONG_IMAGE_MAX_SOURCES);

  // 每张的纵向位置先按顺序算好：缩放是并发的，边缩放边累加会让「谁在上面」取决于
  // 哪张先解码完，成品顺序就跟 attempt 顺序对不上。
  const tops: number[] = [];
  let top = 0;
  for (const height of layout.heights) {
    tops.push(top);
    top += height;
  }

  const layers = await Promise.all(
    used.map(async (source, index) => ({
      input: await sharp(source.bytes)
        .resize({ width: layout.width, height: layout.heights[index]!, fit: "fill" })
        .png()
        .toBuffer(),
      left: 0,
      top: tops[index]!,
    })),
  );

  const stackedHeight = layout.heights.reduce((sum, height) => sum + height, 0);
  const stacked = await sharp({
    create: {
      width: layout.width,
      height: stackedHeight,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite(layers)
    .png()
    .toBuffer();

  const bytes =
    layout.outputHeight === stackedHeight
      ? stacked
      : await sharp(stacked)
          .resize({ width: layout.outputWidth, height: layout.outputHeight, fit: "fill" })
          .png()
          .toBuffer();

  return { bytes, width: layout.outputWidth, height: layout.outputHeight };
}
