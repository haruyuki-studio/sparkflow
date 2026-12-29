/**
 * 图片生成的调用契约（docs/prd/05-image-generation.md MUST 1、MUST 2）：
 * 业务代码只依赖 `ImageGenerator`，真实实现是 `image.ts` 的 `MagpieImageGenerator`，
 * 自动化验收用 `mock.ts` 的 `MockImageGenerator`。选择在 `service.ts` 的 `resolveImageGenerator`。
 *
 * 一图对一图（ADR 0008）：一次 `generate` 只带**一张**原图，期望拿回一张成品图。
 * 要不要跳过某张由上层决定，实现只负责一次调用。
 */

/** 一次出图的结果：字节已取回（内联或从网关下载），落盘与写库由上层完成。 */
export interface GeneratedImage {
  bytes: Buffer;
  mimeType: string;
  /** 展示用文件名；不参与落盘路径（路径由服务端生成）。 */
  fileName?: string;
  width?: number | null;
  height?: number | null;
}

/** 一次「按这张原图重绘」的请求。 */
export interface GenerateImageInput {
  prompt: string;
  /** 原图，`data:<mime>;base64,<...>` 形式（已压缩成 JPEG，长边 ≤ 1536）。 */
  image: string;
  /** 尺寸；null 表示省略，用上游默认。 */
  size: string | null;
  /** 快照里的模型；null 表示没指定，用图片网关配置的模型（设置页「模型」字段）。 */
  model: string | null;
}

/** 图片生成通道。返回的字节已经取回，落盘与写库由调用方负责。 */
export interface ImageGenerator {
  generate(input: GenerateImageInput, options?: { signal?: AbortSignal }): Promise<GeneratedImage[]>;
}
