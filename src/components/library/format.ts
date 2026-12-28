/**
 * 素材的展示文字：卡片与详情弹窗共用一套，避免两处各拼一遍。
 */
import { formatMegabytes } from "@/modules/asset/upload";
import type { AssetView } from "@/modules/asset/service";

/** 卡片副标题与详情弹窗的元信息：类型 · 体积。 */
export function formatAssetMeta(asset: Pick<AssetView, "kindLabel" | "size">): string {
  return `${asset.kindLabel} · ${formatMegabytes(asset.size)}`;
}
