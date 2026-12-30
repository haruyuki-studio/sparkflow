import type { CSSProperties } from "react";

import type { TaskPurpose } from "@/modules/task/schema";

/** 卡片级缩略图宽度：与素材库 `?w=400` 保持一致。 */
export const CARD_THUMBNAIL_WIDTH = 400;

/**
 * 给地址补上缩略宽度参数，已有 `?w=` 的地址原样保留（不拼出第二个 `?`）。
 *
 * 路由仍归服务端：这里只加查询参数，不改路径本身。
 */
function withThumbnailWidth(imageUrl: string, width: number): string {
  const hashIndex = imageUrl.indexOf("#");
  const hash = hashIndex >= 0 ? imageUrl.slice(hashIndex) : "";
  const base = hashIndex >= 0 ? imageUrl.slice(0, hashIndex) : imageUrl;
  const queryIndex = base.indexOf("?");
  const path = queryIndex >= 0 ? base.slice(0, queryIndex) : base;
  const params = new URLSearchParams(queryIndex >= 0 ? base.slice(queryIndex + 1) : "");
  if (params.has("w")) return imageUrl;
  params.set("w", String(width));
  return `${path}?${params.toString()}${hash}`;
}

/**
 * 任务卡与素材槽位的缩略图样式（`docs/prd/03-tasks.md`：没有成品图时用第一张素材）。
 *
 * 图片地址由服务端给（素材模块的 `AssetView.imageUrl` → `/api/files/assets/<id>`），
 * 这里补上 `?w=` 宽度参数，避免缩略图位置直接下载原图。
 *
 * 用 background 而不是 `<img>`：素材文件缺失时留白，不显示破图。
 */
export function thumbnailStyle(
  imageUrl: string | null | undefined,
  purpose: TaskPurpose | null,
  width: number = CARD_THUMBNAIL_WIDTH,
): CSSProperties {
  if (!imageUrl) return {};
  const backgroundImage = `url("${withThumbnailWidth(imageUrl, width)}")`;
  // 四方连续按 33% 平铺，让人一眼看出这是可无缝平铺的材质图（`workbench.md` §7.3）。
  if (purpose === "seamless") {
    return { backgroundImage, backgroundSize: "33%", backgroundRepeat: "repeat" };
  }
  // 第二个参数是「用途」而不是「素材类型」：只有用途决定要不要平铺；
  // 素材选择器只是想看一眼素材长相，传 `null` 一律裁切。
  return { backgroundImage, backgroundSize: "cover", backgroundPosition: "center" };
}
