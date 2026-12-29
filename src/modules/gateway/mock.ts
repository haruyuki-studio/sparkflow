/**
 * mock 出图适配器：`GENERATION_ADAPTER=mock` 时启用（docs/acceptance.md 第 3 节）。
 *
 * 不调任何上游：用 sharp 按请求尺寸画一张纯色 PNG，颜色由提示词决定，
 * 所以同一段每次渲出来的颜色一致，阶段之间又互相区分得开——
 * 界面上看得到「这一段换了一张图」，e2e 也不需要预置图片文件。
 *
 * 失败按脚本标记触发（`mock:fail-image-all`）：标记只能出现在提示词里，
 * 而提示词里唯一来自用户的部分是材质与场景风格，所以 e2e 把标记填进材质
 * 就能驱动真实的失败路径，不需要测试接口。断花标记（`mock:seam-broken`）同理：
 * 它在右缘压一条亮带，于是接缝落差真的超过阈值，验收不必等真实网关。
 */
import sharp from "sharp";
import { StageError } from "@/lib/job-failure";
import { UPSTREAM_ERROR_CODES } from "./errors";
import { describeImageFailure } from "./failure";
import type { GenerateImageInput, GeneratedImage, ImageGenerator } from "./image-types";
import { MOCK_SCRIPT_HINTS, hasMockHint, mockDelayMs } from "./mock-script";

/** 上游额度封顶的 429 回包（与 magpie 真实回包同形，带额度标记）。 */
const MOCK_QUOTA_BODY = '{"error":{"message":"insufficient_quota: usage cap reached"}}';

/** 上游普通限流的 429 回包（不含额度标记）。 */
const MOCK_RATE_LIMIT_BODY = '{"error":{"message":"rate limit exceeded, retry later"}}';

/** 尺寸解析不出来时用的边长：正方形，够下游缩略图与落盘用。 */
const FALLBACK_EDGE = 1024;

/** 尺寸上限：mock 只用于测试，不让人把一次执行拖成拼一张巨图。 */
const MAX_EDGE = 4096;

/** 把 `1024x1024` 解析成宽高；解析不出来回正方形兜底。 */
export function parseMockSize(size: string | null): { width: number; height: number } {
  const matched = size ? /^(\d+)x(\d+)$/.exec(size.trim()) : null;
  if (!matched) {
    return { width: FALLBACK_EDGE, height: FALLBACK_EDGE };
  }
  const width = clampEdge(Number.parseInt(matched[1] ?? "", 10));
  const height = clampEdge(Number.parseInt(matched[2] ?? "", 10));
  return { width, height };
}

function clampEdge(value: number): number {
  if (!Number.isInteger(value) || value <= 0) {
    return FALLBACK_EDGE;
  }
  return Math.min(value, MAX_EDGE);
}

/**
 * 由提示词取一个稳定的颜色：同一个提示词永远同一色，换一段就换一色。
 * 三个通道各自从提示词的不同位置取字节，避免只差一个字的提示词撞成同色。
 */
export function mockColorOf(prompt: string): { r: number; g: number; b: number } {
  let hash = 0;
  for (let index = 0; index < prompt.length; index += 1) {
    hash = (hash * 31 + prompt.charCodeAt(index)) % 0xffffff;
  }
  return {
    r: 64 + (hash & 0x7f),
    g: 64 + ((hash >> 8) & 0x7f),
    b: 64 + ((hash >> 16) & 0x7f),
  };
}
/** 断花亮带占宽度的比例：够宽才盖得住折边那条窄带，右缘的图案才不会跟着折过去。 */
const SEAM_EDGE_RATIO = 0.1;

/**
 * 画一张 mock 图：纯色底，带断花标记时在右缘压一条白色亮带。
 *
 * 亮带让首末两列的色差远大于图内相邻列的平均色差，接缝落差因此远高于阈值 1.3 ——
 * 验收「≥ 1.3 判未通过」用的就是这张图（`mock:seam-broken`，MKACG-1089）。
 */
async function renderMockImage(options: {
  width: number;
  height: number;
  color: { r: number; g: number; b: number };
  brokenSeam: boolean;
}): Promise<Buffer> {
  const image = sharp({
    create: {
      width: options.width,
      height: options.height,
      channels: 3,
      background: options.color,
    },
  });

  if (!options.brokenSeam) {
    return image.png().toBuffer();
  }

  const band = Math.max(1, Math.round(options.width * SEAM_EDGE_RATIO));
  return image
    .composite([
      {
        input: Buffer.alloc(band * options.height * 3, 0xff),
        raw: { width: band, height: options.height, channels: 3 },
        left: options.width - band,
        top: 0,
      },
    ])
    .png()
    .toBuffer();
}

export class MockImageGenerator implements ImageGenerator {
  async generate(input: GenerateImageInput): Promise<GeneratedImage[]> {
    if (hasMockHint(input.prompt, MOCK_SCRIPT_HINTS.failImage)) {
      throw new StageError(UPSTREAM_ERROR_CODES.rejected, "上游拒绝了这次生成（mock 脚本触发）");
    }

    // 额度封顶与普通限流都走真实出图客户端的同一套分类与文案，mock 不另写说法。
    if (hasMockHint(input.prompt, MOCK_SCRIPT_HINTS.failImageQuota)) {
      const failure = describeImageFailure(429, MOCK_QUOTA_BODY);
      throw new StageError(failure.code, failure.message);
    }
    if (hasMockHint(input.prompt, MOCK_SCRIPT_HINTS.failImageRateLimit)) {
      const failure = describeImageFailure(429, MOCK_RATE_LIMIT_BODY);
      throw new StageError(failure.code, failure.message);
    }

    const delay = mockDelayMs(input.prompt);
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    const { width, height } = parseMockSize(input.size);
    const { r, g, b } = mockColorOf(input.prompt);
    const bytes = await renderMockImage({
      width,
      height,
      color: { r, g, b },
      brokenSeam: hasMockHint(input.prompt, MOCK_SCRIPT_HINTS.brokenSeam),
    });

    return [{ bytes, mimeType: "image/png", width, height }];
  }
}
