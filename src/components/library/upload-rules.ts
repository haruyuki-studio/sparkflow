/**
 * 上传前的本地校验（docs/prd/02-library.md MUST 4：越界要在提交前给出可读原因）。
 *
 * 这里只挡「明显不合格」的一层，真正的判定仍在服务端按字节重做一遍：
 * 浏览器给的 `type` 可以随便写，所以本地这层看的是类型与体积两条硬规则。
 */
import {
  ASSET_KIND_LABELS,
  ASSET_KINDS,
  MAX_ASSET_BYTES,
  MAX_ASSET_NAME_LENGTH,
  type AssetKind,
} from "@/modules/asset/schema";
import { formatMegabytes } from "@/modules/asset/upload";

/** 上传弹窗支持的图片类型，用于 `<input accept>`。 */
export const UPLOAD_ACCEPT = "image/jpeg,image/png";

/** 图片格式与体积的说明文案，跟随 `MAX_ASSET_BYTES` 一起变。 */
export function uploadLimitsHint(): string {
  return `支持 JPG / PNG，单个不超过 ${formatMegabytes(MAX_ASSET_BYTES)}`;
}

export interface UploadDraft {
  file: File | null;
  name: string;
  kind: string;
}

/** 文件名的非扩展名部分，用作素材名的默认值。 */
export function defaultAssetName(fileName: string): string {
  const trimmed = fileName.trim();
  const dot = trimmed.lastIndexOf(".");
  const stem = dot > 0 ? trimmed.slice(0, dot) : trimmed;
  return stem.slice(0, MAX_ASSET_NAME_LENGTH) || trimmed.slice(0, MAX_ASSET_NAME_LENGTH);
}

/**
 * 返回第一条可读的不合格原因；全部通过时返回 `null`。
 * 顺序有意：先「有没有图」，再「图对不对」，最后才是名称。
 */
export function validateUploadDraft(draft: UploadDraft): string | null {
  const { file, name, kind } = draft;
  if (!file) return "请选择要上传的图片";

  if (!(ASSET_KINDS as readonly string[]).includes(kind)) return "请选择素材类型";

  if (file.size > MAX_ASSET_BYTES) {
    return `${file.name} 超过 ${formatMegabytes(MAX_ASSET_BYTES)}（当前 ${formatMegabytes(file.size)}）`;
  }

  if (file.type && !file.type.match(/^image\/(jpeg|png)$/)) {
    return `${file.name} 不是 JPG 或 PNG 图片`;
  }

  const trimmed = name.trim();
  if (trimmed.length === 0) return "请填写素材名称";
  if (trimmed.length > MAX_ASSET_NAME_LENGTH) return "素材名称过长";

  return null;
}

/** 上传弹窗里「素材类型」下拉的选项，顺序与 `ASSET_KINDS` 一致。 */
export const UPLOAD_KIND_OPTIONS: readonly { value: AssetKind; label: string }[] = ASSET_KINDS.map(
  (kind) => ({ value: kind, label: ASSET_KIND_LABELS[kind] }),
);
