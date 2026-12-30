/**
 * 上传链路的纯函数：真实图片类型、storage_key 与文件名、体积上限、筛选参数归一化。
 *
 * 全部是纯函数（不碰磁盘、不碰数据库），单测直接断言；读字节、落盘与入库在 `service.ts`。
 */
import { AppError } from "@/lib/errors";
import {
  ASSET_KIND_FILTER_ALL,
  ASSET_KINDS,
  ASSET_MIME_TYPE_EXTENSIONS,
  MAX_ASSET_BYTES,
  MAX_ASSET_NAME_LENGTH,
  type AssetKind,
  type AssetKindFilter,
  type AssetMimeType,
} from "./schema";

/** 素材原图在 `UPLOAD_DIR` 下的子目录（docs/architecture.md 第 5 节）。 */
export const ASSET_STORAGE_DIR = "assets";

/** PNG：89 50 4E 47 0D 0A 1A 0A；JPEG：FF D8 FF。 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

/** 按文件内容判断图片类型；不是 JPG / PNG 时返回 `null`。 */
export function detectImageMimeType(bytes: Uint8Array): AssetMimeType | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return "image/png";
  if (startsWith(bytes, JPEG_SIGNATURE)) return "image/jpeg";
  return null;
}

/** 素材在磁盘上的相对路径：`assets/<素材 id>.<扩展名>`。 */
export function assetStorageKey(id: string, mimeType: AssetMimeType): string {
  return `${ASSET_STORAGE_DIR}/${id}.${ASSET_MIME_TYPE_EXTENSIONS[mimeType]}`;
}

/**
 * 保留上传时的原始文件名，只做三件事：去掉路径、去掉控制字符、按素材名上限截断。
 * 它只用于展示元信息，不参与磁盘路径，所以不需要更严格的白名单。
 */
export function sanitizeUploadedFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned.slice(0, MAX_ASSET_NAME_LENGTH) || "未命名图片";
}

/** 上传体积校验：超过上限就抛 `FILE_TOO_LARGE`，信息里带上上限与实际大小。 */
export function assertAssetUploadSize(byteLength: number): void {
  if (byteLength <= MAX_ASSET_BYTES) return;
  throw new AppError(
    "FILE_TOO_LARGE",
    `单个素材不能超过 ${formatMegabytes(MAX_ASSET_BYTES)}（当前 ${formatMegabytes(byteLength)}）`,
    { details: { limitBytes: MAX_ASSET_BYTES, actualBytes: byteLength } },
  );
}

/** 上传类型校验：内容不是 JPG / PNG 就抛 `UNSUPPORTED_TYPE`。 */
export function assertAssetUploadType(mimeType: AssetMimeType | null): asserts mimeType is AssetMimeType {
  if (mimeType) return;
  throw new AppError("UNSUPPORTED_TYPE", "只支持 JPG 与 PNG 图片", {
    details: { accepted: ASSET_MIME_TYPE_EXTENSIONS },
  });
}

/** 体积展示：不足 1MB 显示 KB 整数（如 `18KB`），之上维持一位小数的 MB；不出现 `0MB`。 */
export function formatMegabytes(bytes: number): string {
  const kilobytes = Math.round(bytes / 1024);
  if (kilobytes < 1024) return `${kilobytes}KB`;

  const megabytes = bytes / (1024 * 1024);
  return `${megabytes >= 10 ? Math.round(megabytes) : Math.round(megabytes * 10) / 10}MB`;
}

/** 查询参数里的类型筛选：空、`all`、或未知取值都归到「全部」。 */
export function normalizeAssetKindFilter(value: string | null | undefined): AssetKindFilter {
  const candidate = (value ?? "").trim();
  return (ASSET_KINDS as readonly string[]).includes(candidate)
    ? (candidate as AssetKind)
    : ASSET_KIND_FILTER_ALL;
}

export interface AssetFilter {
  /** 素材名关键词，已去掉首尾空白；空串表示不筛。 */
  q: string;
  /** 素材类型；`null` 表示不筛类型。 */
  kind: AssetKind | null;
}

export const EMPTY_ASSET_FILTER: AssetFilter = { q: "", kind: null };

/** 把 `?q=&kind=` 归一化成内部筛选条件：关键词去空白并截断，类型只认三个取值。 */
export function normalizeAssetQuery(searchParams: URLSearchParams): AssetFilter {
  const kind = normalizeAssetKindFilter(searchParams.get("kind"));
  return {
    q: (searchParams.get("q") ?? "").trim().slice(0, MAX_ASSET_NAME_LENGTH),
    kind: kind === ASSET_KIND_FILTER_ALL ? null : kind,
  };
}

/** `?w=` 缩略宽度：只接受 1–2048 的整数，其它一律当作没有传。 */
export function parseThumbnailWidth(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const width = Number(raw);
  if (!Number.isInteger(width) || width < 1 || width > 2048) return undefined;
  return width;
}
