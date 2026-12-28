/**
 * 素材的写入参数（docs/prd/00-overview.md 第 7 节 `asset`）。
 *
 * 三类素材分开管：图案源图 `motif`、场景底图 `scene`、白底底图 `white`。
 */
import { z } from "zod";

export const ASSET_KINDS = ["motif", "scene", "white"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  motif: "图案源图",
  scene: "场景底图",
  white: "白底底图",
};

export const createAssetSchema = z.object({
  name: z.string().trim().min(1, "请填写素材名称").max(120, "素材名称过长"),
  kind: z.enum(ASSET_KINDS),
  fileName: z.string().trim().min(1),
  storageKey: z.string().trim().min(1),
  mimeType: z.string().trim().min(1),
  size: z.number().int().nonnegative(),
});

export type CreateAssetInput = z.infer<typeof createAssetSchema>;
