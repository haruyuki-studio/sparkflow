/**
 * 素材的类型、上限与写入参数（docs/prd/00-overview.md 第 7 节 `asset`、docs/prd/02-library.md）。
 *
 * 三类素材分开管：图案源图 `motif`、场景底图 `scene`、白底底图 `white`。
 * 类型、文案、上限与「哪类素材能给哪个用途」都登记在这里一份：页面、路由、接口都从这里取，
 * 新增一条只改这一处，不在组件里写死（AGENTS.md 硬性规则 1）。
 */
import { z } from "zod";
import { TASK_PURPOSE_LABELS, type TaskPurpose } from "@/modules/task/purposes";

export const ASSET_KINDS = ["motif", "scene", "white"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  motif: "图案源图",
  scene: "场景底图",
  white: "白底底图",
};

/** 类型筛选的「全部」档：只用于页面与查询参数，不是一种素材类型。 */
export const ASSET_KIND_FILTER_ALL = "all";
export type AssetKindFilter = AssetKind | typeof ASSET_KIND_FILTER_ALL;

/** 素材名上限：只防超长输入，不是产品规则。 */
export const MAX_ASSET_NAME_LENGTH = 120;

/** 单个素材体积上限（docs/prd/02-library.md MUST 4）。界面与服务端共用这一份。 */
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;

/**
 * 只接受这两种图片（MUST 4）。判定看文件内容的魔数，不看扩展名与浏览器给的 `type`：
 * 把 `.gif` 改名成 `.png` 也拦得住。
 */
export const ASSET_MIME_TYPES = ["image/jpeg", "image/png"] as const;
export type AssetMimeType = (typeof ASSET_MIME_TYPES)[number];

/** 落盘用的扩展名，按真实类型给，不按上传时的文件名。 */
export const ASSET_MIME_TYPE_EXTENSIONS: Record<AssetMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
};

/** 详情弹窗里的一个主操作：带着这张素材进向导的第一步。 */
export interface AssetPrimaryAction {
  readonly purpose: TaskPurpose;
  readonly label: string;
}

/**
 * 素材类型 → 主操作（MUST 2：详情弹窗只给这张表列出的用途，不给别的入口）。
 * 用途文案取自任务模块的常量，避免同一句用途在两个模块各写一遍。
 */
export const ASSET_PRIMARY_ACTIONS: Record<AssetKind, readonly AssetPrimaryAction[]> = {
  motif: [
    { purpose: "compose", label: TASK_PURPOSE_LABELS.compose },
    { purpose: "seamless", label: TASK_PURPOSE_LABELS.seamless },
  ],
  scene: [{ purpose: "compose", label: TASK_PURPOSE_LABELS.compose }],
  white: [{ purpose: "white", label: TASK_PURPOSE_LABELS.white }],
};

export const assetNameSchema = z
  .string()
  .trim()
  .min(1, "请填写素材名称")
  .max(MAX_ASSET_NAME_LENGTH, "素材名称过长");

export const assetKindSchema = z.enum(ASSET_KINDS);

export const createAssetSchema = z.object({
  id: z.string().trim().min(1),
  name: assetNameSchema,
  kind: assetKindSchema,
  fileName: z.string().trim().min(1),
  storageKey: z.string().trim().min(1),
  mimeType: z.enum(ASSET_MIME_TYPES),
  size: z.number().int().nonnegative(),
});

export type CreateAssetInput = z.infer<typeof createAssetSchema>;

/** 改名 / 改类型：两样都可选，至少要给一样（路由层保证不为空对象）。 */
export const updateAssetSchema = z
  .object({
    name: assetNameSchema.optional(),
    kind: assetKindSchema.optional(),
  })
  .refine((value) => value.name !== undefined || value.kind !== undefined, {
    message: "没有要修改的内容",
  });

export type UpdateAssetInput = z.infer<typeof updateAssetSchema>;
