/**
 * mock 出图适配器的脚本标记（`GENERATION_ADAPTER=mock`，docs/acceptance.md 第 3 节）。
 *
 * 标记只能出现在提示词里，提示词里唯一来自用户的部分是材质与场景风格，
 * 所以 e2e 把标记填进材质就能驱动真实的失败与慢速路径，不需要测试接口。
 */
export const MOCK_SCRIPT_HINTS = {
  /** 每一次图片调用都失败：用来验证「失败原因可见、不产生半成品」。 */
  failImage: "mock:fail-image-all",
  /**
   * 出图接口返回 429 且回包带额度标记（MKACG-1086）：验证界面说的是「额度用尽」，
   * 不是「提示词、尺寸或画质不被接受」。文案与分类复用真实出图客户端的同一份实现。
   */
  failImageQuota: "mock:fail-image-quota",
  /** 出图接口返回普通 429（限流，不带额度标记）：验证界面说的是「请稍后重试」。 */
  failImageRateLimit: "mock:fail-image-rate-limit",
  /**
   * 每次图片调用先等 n 毫秒（后面接 `-<n>`）：验证界面上的进度能真的走起来。
   * mock 出图只花几毫秒，不加延时的话一次多图生成在界面上抓不到「中间进度」。
   */
  delayImageMs: "mock:delay-image-ms",
  /**
   * 右缘压一条亮带：首末两列色差远大于图内相邻列，接缝落差远高于阈值 1.3。
   * 纯色图任意两列相同、落差恒为 0，验收「落差 ≥ 1.3 判未通过」需要一张真的断花的图（MKACG-1089）。
   */
  brokenSeam: "mock:seam-broken",
} as const;

/** 延时上限：脚本标记只用于测试，不让人把一次生成拖成几分钟。 */
const MAX_MOCK_DELAY_MS = 5_000;

/**
 * 从提示词里读「每次图片调用先等多少毫秒」（`mock:delay-image-ms-250`）。
 * 超过上限按上限算；读不出来时返回 0，调用方不需要额外判断。
 */
export function mockDelayMs(prompt: string): number {
  const matched = new RegExp(`${MOCK_SCRIPT_HINTS.delayImageMs}-(\\d+)`).exec(prompt);
  if (!matched) return 0;
  const value = Number.parseInt(matched[1] ?? "", 10);
  return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_MOCK_DELAY_MS) : 0;
}

/** 提示词里是否带了这个标记。 */
export function hasMockHint(prompt: string | null | undefined, hint: string): boolean {
  return prompt?.includes(hint) ?? false;
}
