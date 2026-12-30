/**
 * 后处理（`docs/acceptance/test-cases.md` 的 F-02）：成品图的放大与统一尺寸。
 *
 * 与商品长图同一套做法——后处理是成品图的派生操作，实时算、不落库、不建表、不加迁移。
 * 这里只放纯函数：算目标像素、拼下载文件名。解码与合成在 `service.ts`，
 * 于是这些规则能被单测逐条断言，不必起 sharp，也不必连数据库。
 */
import { AppError } from "@/lib/errors";
import { MIN_EDGE, OUTPUT_MAX_EDGE, SIZE_STEP } from "./paths";

/** `?op=` 的两个取值，与界面上那两个按钮一一对应。 */
export const POST_OP_UPSCALE = "upscale";
export const POST_OP_FIT = "fit";
export const POST_OPS = [POST_OP_UPSCALE, POST_OP_FIT] as const;

export type PostOp = (typeof POST_OPS)[number];

/** 没有成品图时的业务子码（`error.details.code`）。 */
export const POST_NEEDS_ARTIFACT = "POST_NEEDS_ARTIFACT";

export const POST_NEEDS_ARTIFACT_MESSAGE = "这个任务还没有成品图，先执行一次再来后处理";

/** 没有成品图：接口返回 409，界面据此把按钮置灰并给一行说明。 */
export function noArtifactForPostProcess(): AppError {
  return new AppError("CONFLICT", POST_NEEDS_ARTIFACT_MESSAGE, {
    details: { code: POST_NEEDS_ARTIFACT },
  });
}

/** 一组像素尺寸。 */
export interface PostSize {
  readonly width: number;
  readonly height: number;
}

/** 统一尺寸的版式：缩放后的像素，以及它在画布里的粘贴位置。 */
export interface FitPlan extends PostSize {
  readonly pasteLeft: number;
  readonly pasteTop: number;
}

/** `?op=` 取值 → 两个操作之一；别的一律 null，由调用方报 400。 */
export function postOpOf(value: string | null): PostOp | null {
  return POST_OPS.includes(value as PostOp) ? (value as PostOp) : null;
}

/**
 * 像素边长合不合法：与上游尺寸推导同一套区间与步进（`paths.ts` 的 `MIN_EDGE` /
 * `SIZE_STEP` / `OUTPUT_MAX_EDGE`），越界或不在步进上都不收。
 */
export function isPostEdgeOf(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= MIN_EDGE &&
    value <= OUTPUT_MAX_EDGE &&
    value % SIZE_STEP === 0
  );
}

/** 查询串里的像素边长：缺失、不是纯数字、越界都返回 null，由调用方报 400。 */
export function postEdgeParamOf(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return isPostEdgeOf(parsed) ? parsed : null;
}

/**
 * 放大版式：按长边等比放大到 `edge`。
 *
 * 源长边已经不小于 `edge` 时原样返回——缩小是「统一尺寸」的事，不是放大该干的。
 * 短边按同一比例取整，至少 1 像素。
 */
export function upscalePlanOf(source: PostSize, edge: number): PostSize {
  const longEdge = Math.max(source.width, source.height);
  if (!(longEdge > 0) || longEdge >= edge) {
    return { width: source.width, height: source.height };
  }

  const scale = edge / longEdge;
  return {
    width: Math.max(1, Math.round(source.width * scale)),
    height: Math.max(1, Math.round(source.height * scale)),
  };
}

/**
 * 统一尺寸版式：等比缩放到能整张装进画布（contain），居中，剩余区域由调用方补白底。
 *
 * 源比画布小时按同一规则放大——「统一尺寸」交付的是画布那一档像素，
 * 不是把小图原样贴进去再留一圈更大的边。
 */
export function fitPlanOf(source: PostSize, canvas: PostSize): FitPlan {
  // 源尺寸不合法时退回整块画布，让上游像素不被 0 除（与 `resize.ts` 同一条退化规则）。
  if (!(source.width > 0) || !(source.height > 0)) {
    return { width: canvas.width, height: canvas.height, pasteLeft: 0, pasteTop: 0 };
  }

  const scale = Math.min(canvas.width / source.width, canvas.height / source.height);
  const width = Math.max(1, Math.min(canvas.width, Math.round(source.width * scale)));
  const height = Math.max(1, Math.min(canvas.height, Math.round(source.height * scale)));

  return {
    width,
    height,
    pasteLeft: Math.max(0, Math.floor((canvas.width - width) / 2)),
    pasteTop: Math.max(0, Math.floor((canvas.height - height) / 2)),
  };
}

/** 文件名里不能出现的字符：路径分隔符、Windows 保留字符与控制字符。 */
const UNSAFE_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/** 标题洗净后什么都不剩时用的兜底名。 */
const FALLBACK_FILENAME_BASE = "成品图";

/** 下载文件名：`<任务标题>-<op>.png`。标题是人起的，可能带斜杠或换行，必须洗掉。 */
export function postFilenameOf(title: string, op: PostOp): string {
  const base = title.replace(UNSAFE_FILENAME_CHARS, "").replace(/\s+/g, " ").trim();
  return `${base === "" ? FALLBACK_FILENAME_BASE : base}-${op}.png`;
}

/**
 * `content-disposition`：`filename` 给只认 ASCII 的老客户端（中文换成 `_`），
 * `filename*` 给浏览器还原中文名。响应头只能是 ASCII，中文直接写进去会被拒绝。
 */
export function contentDispositionOf(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${rfc5987Of(filename)}`;
}

/** RFC 5987 的 attr-char 之外的字符一律百分号编码（`'` `(` `)` `*` 都不在 attr-char 里）。 */
function rfc5987Of(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
