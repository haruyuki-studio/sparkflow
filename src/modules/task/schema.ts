/**
 * 任务的登记表与写入参数（docs/prd/00-overview.md 第 2、3、7 节、docs/prd/03-tasks.md）。
 *
 * 一个任务 = 一个用途 + 一组素材槽位 + 一份参数 + 一条状态。用途、参数取值、槽位需求、
 * 五步名称与状态文案都登记在这里：向导、列表与任务详情读同一份，新增一项只改这一处。
 */
import { z } from "zod";
import { ASSET_KINDS, type AssetKind } from "@/modules/asset/schema";
import {
  TASK_PURPOSES,
  TASK_PURPOSE_DESCRIPTIONS,
  TASK_PURPOSE_LABELS,
  TASK_PURPOSE_TAGS,
  type TaskPurpose,
} from "./purposes";

// 用途词汇住在 `./purposes.ts`（它是一个不引其它模块的叶子），这里连同类型一起转出去，
// 页面、路由与测试继续从 `@/modules/task/schema` 取同一份。
export { TASK_PURPOSES, TASK_PURPOSE_DESCRIPTIONS, TASK_PURPOSE_LABELS, TASK_PURPOSE_TAGS };
export type { TaskPurpose };

/**
 * 五步流程的名称与顺序（docs/prd/00-overview.md 第 3 节）。
 *
 * MUST：向导步骤条、任务详情与总览逐字一致，顺序不能跳步。
 */
export const TASK_STEPS = ["素材与用途", "确认参数", "执行", "校验与评审", "输出与交付"] as const;
export type TaskStep = (typeof TASK_STEPS)[number];

/** 任务状态只由执行结果派生，不由界面直接改（docs/prd/00-overview.md 第 7 节）。 */
export const TASK_STATUSES = ["draft", "running", "review", "done", "failed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  draft: "草稿",
  running: "进行中",
  review: "待校验",
  done: "已完成",
  failed: "失败",
};

/** 任务列表的状态筛选（docs/prd/03-tasks.md：全部 / 待校验 / 进行中 / 草稿 / 已完成）。 */
export const TASK_STATUS_FILTERS = [
  { value: "", label: "全部" },
  { value: "review", label: TASK_STATUS_LABELS.review },
  { value: "running", label: TASK_STATUS_LABELS.running },
  { value: "draft", label: TASK_STATUS_LABELS.draft },
  { value: "done", label: TASK_STATUS_LABELS.done },
] as const;

export const TASK_RATIOS = ["4:3", "3:4", "1:1"] as const;
export type TaskRatio = (typeof TASK_RATIOS)[number];

export const TASK_MATERIALS = ["TPU", "复合布", "仿布", "棉麻"] as const;
export type TaskMaterial = (typeof TASK_MATERIALS)[number];

export const TASK_OUTPUT_SIZES = ["8K", "4K", "2K"] as const;
export type TaskOutputSize = (typeof TASK_OUTPUT_SIZES)[number];

/**
 * 尺寸像素直写的约束（F-08）：与管线层的尺寸推导同一口径 —— 32 步进、512–8192。
 *
 * 这里不复用 `pipeline/paths.ts` 的常量：管线依赖任务模块，反向引用会成环。
 */
export const PIXEL_SIZE_MIN_EDGE = 512;
export const PIXEL_SIZE_MAX_EDGE = 8192;
export const PIXEL_SIZE_STEP = 32;
export const PIXEL_SIZE_ERROR = "尺寸像素要 512–8192 之间、32 的倍数";

const PIXEL_SIZE_PATTERN = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/;

/** 像素直写 `宽x高` 的宽高（`x` 与 `×` 都收）；不是这个写法时返回 null。 */
function pixelEdgesOf(value: string): readonly [number, number] | null {
  const matched = PIXEL_SIZE_PATTERN.exec(value);
  return matched ? [Number(matched[1]), Number(matched[2])] : null;
}

function isAllowedPixelEdge(edge: number): boolean {
  return edge >= PIXEL_SIZE_MIN_EDGE && edge <= PIXEL_SIZE_MAX_EDGE && edge % PIXEL_SIZE_STEP === 0;
}

/** 像素直写：宽高都要是 32 的倍数且在 512–8192 之间，解析后统一成 `宽x高`。 */
export const pixelSizeSchema = z.string().transform((value, ctx) => {
  const edges = pixelEdgesOf(value);
  if (!edges || !isAllowedPixelEdge(edges[0]) || !isAllowedPixelEdge(edges[1])) {
    ctx.addIssue({ code: "custom", message: PIXEL_SIZE_ERROR });
    return z.NEVER;
  }
  return `${edges[0]}x${edges[1]}`;
});

/** 任务的输出尺寸：档位名（8K / 4K / 2K）或像素直写（如 `1024x1536`）。 */
export const taskOutputSizeSchema = z.union(
  [z.enum(TASK_OUTPUT_SIZES), pixelSizeSchema],
  PIXEL_SIZE_ERROR,
);

/** 界面上的尺寸文案：档位名原样，像素串写成 `宽×高`。 */
export function outputSizeTextOf(outputSize: string): string {
  const edges = pixelEdgesOf(outputSize);
  return edges ? `${edges[0]}×${edges[1]}` : outputSize;
}

export const TASK_SCENE_STYLES = ["奶油原木", "ins 简约", "复古法式", "原木日式"] as const;
export type TaskSceneStyle = (typeof TASK_SCENE_STYLES)[number];

/** 场景风格只有贴图合成与生成场景才有（docs/design/workbench.md §7.5 第 2 步）。 */
export const TASK_SCENE_STYLE_PURPOSES: readonly TaskPurpose[] = ["compose", "scene"];

/** 品类：成品图做出来的东西是哪一类织物（docs/acceptance/test-cases.md F-06、B1 业务定位）。 */
export const TASK_CATEGORIES = ["桌布", "餐桌垫", "电视柜垫", "洗衣机垫", "地垫"] as const;
export type TaskCategory = (typeof TASK_CATEGORIES)[number];

/** 承载物：成品图里这件织物铺在哪上面（F-06、T4 需求）。 */
export const TASK_SURFACES = ["餐桌", "餐边柜", "书桌"] as const;
export type TaskSurface = (typeof TASK_SURFACES)[number];

/**
 * 承载物与场景风格是同一组用途（贴图合成与生成场景）：其余用途的成品里没有「铺在哪」这件事，
 * 所以两者共用 `TASK_SCENE_STYLE_PURPOSES`，不再另立一份用途清单。
 */
export const TASK_CATEGORY_DEFAULT: TaskCategory = "桌布";
export const TASK_SURFACE_DEFAULT: TaskSurface = "餐桌";

/** 素材槽位与素材类型同名：`task_asset.role` 必须与 `asset.kind` 一致。 */
export const TASK_ASSET_ROLES = ASSET_KINDS;
export type TaskAssetRole = AssetKind;

/** 每个用途需要哪几个槽位（docs/prd/00-overview.md 第 2 节素材组合）。 */
export const TASK_PURPOSE_SLOTS: Record<TaskPurpose, readonly TaskAssetRole[]> = {
  compose: ["motif", "scene"],
  white: ["white"],
  seamless: ["motif"],
  scene: ["motif"],
};

/**
 * 批量提交（F-04）只支持单槽位用途：一次 N 张同类素材 → N 个参数相同的任务。
 *
 * 贴图合成有两个槽位（图案源图 + 场景底图），「N 个图案配同一个场景」这种组合口径没定，
 * 不在本单范围，接口收到它返回 400。
 */
export const TASK_BATCH_PURPOSES: readonly TaskPurpose[] = ["white", "seamless", "scene"];

/** 一次批量提交最多几张素材（F-04）。 */
export const TASK_BATCH_MAX_ASSETS = 12;

/** 参数默认值（docs/design/workbench.md §8.7；设置页可改，新建任务时预填）。 */
export const TASK_PARAM_DEFAULTS = {
  ratio: "4:3",
  material: "TPU",
  outputSize: "8K",
  category: TASK_CATEGORY_DEFAULT,
  surface: TASK_SURFACE_DEFAULT,
  unifyLight: true,
} as const satisfies {
  ratio: TaskRatio;
  material: TaskMaterial;
  outputSize: TaskOutputSize;
  category: TaskCategory;
  surface: TaskSurface;
  unifyLight: boolean;
};

export const taskAssetRefSchema = z.object({
  role: z.enum(TASK_ASSET_ROLES, "槽位只能是图案源图、场景底图或白底底图"),
  assetId: z.string().trim().min(1, "素材 id 不能为空"),
});

/**
 * 场景风格与承载物只对「贴图合成 / 生成场景」有效（docs/prd/03-tasks.md 参数表）。
 *
 * 单条创建与批量提交共用这一条规则：批量把参数原样交给同一条建任务路径，
 * 两条接口对同一个参数必须给出同一个结论。
 */
function refineSceneParams(
  input: { purpose: TaskPurpose; sceneStyle?: TaskSceneStyle; surface?: TaskSurface },
  ctx: z.RefinementCtx,
) {
  if (input.sceneStyle && !TASK_SCENE_STYLE_PURPOSES.includes(input.purpose)) {
    ctx.addIssue({
      code: "custom",
      path: ["sceneStyle"],
      message: "这个用途没有场景风格参数",
    });
  }
  if (input.surface && !TASK_SCENE_STYLE_PURPOSES.includes(input.purpose)) {
    ctx.addIssue({
      code: "custom",
      path: ["surface"],
      message: "这个用途没有承载物参数",
    });
  }
}

/**
 * 新建任务（POST /api/tasks）的请求体，与 docs/prd/03-tasks.md 的接口约定一致。
 *
 * 标题不由客户端传：它从用途与主素材名派生（`./draft.ts`），避免同一件事有两个来源。
 */
export const createTaskSchema = z
  .object({
    purpose: z.enum(TASK_PURPOSES, "用途只能是贴图合成、白底处理、四方连续或生成场景"),
    assetIds: z.array(taskAssetRefSchema).min(1, "至少选一张素材"),
    ratio: z.enum(TASK_RATIOS, "比例只能是 4:3、3:4 或 1:1"),
    material: z.enum(TASK_MATERIALS, "材质质感只能是 TPU、复合布、仿布或棉麻"),
    outputSize: taskOutputSizeSchema,
    sceneStyle: z.enum(TASK_SCENE_STYLES, "场景风格不在可选范围内").optional(),
    category: z
      .enum(TASK_CATEGORIES, "品类只能是桌布、餐桌垫、电视柜垫、洗衣机垫或地垫")
      .default(TASK_CATEGORY_DEFAULT),
    surface: z.enum(TASK_SURFACES, "承载物只能是餐桌、餐边柜或书桌").optional(),
    unifyLight: z.boolean().default(TASK_PARAM_DEFAULTS.unifyLight),
  })
  .superRefine(refineSceneParams);

export type CreateTaskInput = z.infer<typeof createTaskSchema>;

/**
 * 批量提交（POST /api/tasks/batch）的请求体（F-04）：一次 N 张同类素材，建 N 个参数相同的任务。
 *
 * 与单条创建只差两处：`assetIds` 是素材 id 数组（槽位由用途唯一决定），
 * 用途限定在 `TASK_BATCH_PURPOSES`。其余参数同名同义，服务层把它们原样交给同一条建任务路径。
 */
export const createTaskBatchSchema = z
  .object({
    purpose: z.enum(TASK_PURPOSES, "用途只能是贴图合成、白底处理、四方连续或生成场景"),
    assetIds: z.array(z.string().trim().min(1, "素材 id 不能为空")).min(1, "至少选一张素材"),
    ratio: z.enum(TASK_RATIOS, "比例只能是 4:3、3:4 或 1:1"),
    material: z.enum(TASK_MATERIALS, "材质质感只能是 TPU、复合布、仿布或棉麻"),
    outputSize: taskOutputSizeSchema,
    sceneStyle: z.enum(TASK_SCENE_STYLES, "场景风格不在可选范围内").optional(),
    category: z
      .enum(TASK_CATEGORIES, "品类只能是桌布、餐桌垫、电视柜垫、洗衣机垫或地垫")
      .default(TASK_CATEGORY_DEFAULT),
    surface: z.enum(TASK_SURFACES, "承载物只能是餐桌、餐边柜或书桌").optional(),
    unifyLight: z.boolean().default(TASK_PARAM_DEFAULTS.unifyLight),
  })
  .superRefine(refineSceneParams);

export type CreateTaskBatchInput = z.infer<typeof createTaskBatchSchema>;


/**
/**
 * 「继续配置」（PATCH /api/tasks/[id]）的请求体：草稿任务的素材槽位与参数。
 *
 * 用途不在这里：它决定需要哪几格素材，改用途等于换一件事做（PRD MUST 4）。
 * `assetIds` 可以不传，表示只改参数、不动素材。
 * `surface` 是否适用由用途决定，服务层按任务已有的用途拒绝（与场景风格同一条规则）。
 */
export const updateTaskParamsSchema = z.object({
  assetIds: z.array(taskAssetRefSchema).min(1, "至少选一张素材").optional(),
  ratio: z.enum(TASK_RATIOS, "比例只能是 4:3、3:4 或 1:1"),
  material: z.enum(TASK_MATERIALS, "材质质感只能是 TPU、复合布、仿布或棉麻"),
  outputSize: taskOutputSizeSchema,
  sceneStyle: z.enum(TASK_SCENE_STYLES, "场景风格不在可选范围内").optional(),
  category: z
    .enum(TASK_CATEGORIES, "品类只能是桌布、餐桌垫、电视柜垫、洗衣机垫或地垫")
    .default(TASK_CATEGORY_DEFAULT),
  surface: z.enum(TASK_SURFACES, "承载物只能是餐桌、餐边柜或书桌").optional(),
  unifyLight: z.boolean().default(TASK_PARAM_DEFAULTS.unifyLight),
});

export type UpdateTaskParamsInput = z.infer<typeof updateTaskParamsSchema>;
/** GET /api/tasks 的查询参数：搜索词与状态可叠加（docs/prd/03-tasks.md AC-03-8）。 */
export const listTasksQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(TASK_STATUSES).optional(),
});

export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
