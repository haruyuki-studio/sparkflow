import type { CSSProperties } from "react";

import type { TaskPurpose } from "@/modules/task/schema";

/**
 * 任务卡与素材槽位的缩略图样式（`docs/prd/03-tasks.md`：没有成品图时用第一张素材）。
 *
 * 图片地址由服务端给（素材模块的 `AssetView.imageUrl` → `/api/files/assets/<id>`），
 * 这里只决定怎么铺：地址不认识就留白，不自己拼路径 —— 路由归素材库，拼错就是全列表空框。
 *
 * 用 background 而不是 `<img>`：素材文件缺失时留白，不显示破图。
 */
export function thumbnailStyle(
  imageUrl: string | null | undefined,
  purpose: TaskPurpose | null,
): CSSProperties {
  if (!imageUrl) return {};
  const backgroundImage = `url("${imageUrl}")`;
  // 四方连续按 33% 平铺，让人一眼看出这是可无缝平铺的材质图（`workbench.md` §7.3）。
  if (purpose === "seamless") {
    return { backgroundImage, backgroundSize: "33%", backgroundRepeat: "repeat" };
  }
  // 第二个参数是「用途」而不是「素材类型」：只有用途决定要不要平铺；
  // 素材选择器只是想看一眼素材长相，传 `null` 一律裁切。
  return { backgroundImage, backgroundSize: "cover", backgroundPosition: "center" };
}
