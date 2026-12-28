/**
 * 四条用途路径（docs/prd/04-pipeline.md「四类用途的四段」）：
 * 一条用途 = 输入素材组合 + 提示词模板 + 参数映射 + 输出规格。
 *
 * 这张表是「这条用途怎么加工」的唯一出处：处理器按用途取模板与规格，页面与路由只按用途
 * 取值，不在自己的分支里写具体用途（AGENTS.md 硬性规则 1）。新增一条用途 = 在 `task`
 * 模块加取值 + 在这里加一行；输入组合仍由 `task` 模块的槽位表管，这里不重复登记。
 *
 * 「参数映射」与「输出规格」是同一个函数的两面：`outputSpecOf` 把任务上固化的
 * 比例 / 输出尺寸 / 材质换成上游认的像素尺寸与提示词参数，成品按它验收。
 * 参数在创建任务时固化了（AC-03-4），所以这里只读任务，不查设置页与当前默认值。
 */
import { AppError } from "@/lib/errors";
import { ASSET_KIND_LABELS } from "@/modules/asset/schema";
import {
  TASK_PURPOSE_SLOTS,
  type TaskAssetRole,
  type TaskOutputSize,
  type TaskPurpose,
  type TaskRatio,
} from "@/modules/task/schema";
import { isKnownPurpose } from "./plan";

/** 任务上固化的参数：`task` 表的五列，创建后不再变。 */
export interface TaskParams {
  readonly ratio: string | null;
  readonly outputSize: string | null;
  readonly material: string | null;
  readonly sceneStyle?: string | null;
  readonly unifyLight?: boolean;
}

/** 一次执行交付的成品规格：比例 / 尺寸 / 材质，全部取自任务参数。 */
export interface OutputSpec {
  readonly ratio: string;
  /** 输出尺寸档位：`8K` / `4K` / `2K`。 */
  readonly outputSize: string;
  readonly material: string;
  /** 上游认的像素尺寸 `宽x高`；参数解析不出来时为 null，交给上游默认。 */
  readonly size: string | null;
}

/** 提示词模板拿到的参数：成品规格 + 场景风格、统一光影与这次用到的素材类型。 */
export interface PromptParams extends OutputSpec {
  readonly sceneStyle: string | null;
  readonly unifyLight: boolean;
  readonly roles: readonly TaskAssetRole[];
}

export type PromptTemplate = (params: PromptParams) => string;

/** 一条用途路径。 */
export interface PurposePath {
  /** 输入素材组合，按槽位顺序：第一项是主素材，中间段拿它当上游的原图。 */
  readonly inputs: readonly TaskAssetRole[];
  /** 提示词模板：这条用途怎么把素材加工成成品，成品规格由参数填。 */
  readonly prompt: PromptTemplate;
}

/**
 * 输出尺寸档位对应的长边像素。
 *
 * 8K 在这里是档位名：上游单边上限 4096（mock 与真实网关都按这个上限出图），所以 8K 取满
 * 4096，4K / 2K 按 3/4、1/2 递减，三档选出来的成品在像素上确实不同。
 */
const OUTPUT_SIZE_EDGES: Record<TaskOutputSize, number> = {
  "8K": 4096,
  "4K": 3072,
  "2K": 2048,
};

/** 比例 → 宽 : 高。 */
const RATIO_FACTORS: Record<TaskRatio, readonly [number, number]> = {
  "4:3": [4, 3],
  "3:4": [3, 4],
  "1:1": [1, 1],
};

/** 上游只接受 32 步进的像素尺寸，单边取值区间与提取链路的尺寸推导一致。 */
const SIZE_STEP = 32;
const MIN_EDGE = 512;
const MAX_EDGE = 4096;

/** `1024x1024` 这种直接写像素的输出尺寸：按原样转发，e2e 用例造的数据仍走这条路。 */
const PIXELS_PATTERN = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/;

function clampEdge(value: number): number {
  return Math.min(MAX_EDGE, Math.max(MIN_EDGE, value));
}

/**
 * 比例 + 输出尺寸 → 上游认的 `宽x高`。
 *
 * 长边按档位取，短边按比例算出来后走 `SIZE_STEP` 步进；任一项不是登记过的取值就返回
 * null，让上游用自己的默认尺寸，而不是瞎猜一个尺寸出来。
 */
export function pixelSizeOf(ratio: string, outputSize: string): string | null {
  const factors = RATIO_FACTORS[ratio as TaskRatio];
  const longEdge = OUTPUT_SIZE_EDGES[outputSize as TaskOutputSize];
  if (!factors || !longEdge) return null;

  const [wide, tall] = factors;
  const shortEdge = clampEdge(
    Math.round((longEdge * Math.min(wide, tall)) / Math.max(wide, tall) / SIZE_STEP) * SIZE_STEP,
  );
  return wide >= tall ? `${longEdge}x${shortEdge}` : `${shortEdge}x${longEdge}`;
}

/**
 * 参数映射 + 输出规格：任务上的五项参数 → 这次执行交付的成品规格。
 *
 * 四条用途共用一套映射（比例、尺寸、材质在向导里对每条用途都是同样的五项参数），
 * 差异只在提示词模板里：同样的规格配不同的加工要求。
 */
export function outputSpecOf(task: TaskParams): OutputSpec {
  const ratio = task.ratio ?? "";
  const outputSize = task.outputSize ?? "";
  const material = task.material ?? "";
  const explicit = PIXELS_PATTERN.exec(outputSize);
  const size = explicit ? `${explicit[1]}x${explicit[2]}` : pixelSizeOf(ratio, outputSize);

  return { ratio, outputSize, material, size };
}


/** 模板拿的全套参数：成品规格 + 场景风格、统一光影与素材类型。 */
export function promptParamsOf(task: TaskParams & { readonly purpose: string }): PromptParams {
  return {
    ...outputSpecOf(task),
    sceneStyle: task.sceneStyle ?? null,
    unifyLight: task.unifyLight ?? false,
    roles: purposePathOf(task.purpose).inputs,
  };
}

/** 「成品规格」那一行：比例、像素、材质一起说，四条用途共用。 */
function specLineOf(params: PromptParams): string {
  const ratio = params.ratio || "上游默认";
  const size = params.size ? `${params.size} 像素` : "上游默认尺寸";
  const material = params.material || "按素材本身的质感";
  return `成品规格：比例 ${ratio}，${size}，材质质感 ${material}`;
}

/** 「素材」那一行：这次挂上的素材类型按槽位顺序写出来，上游据此知道图从哪来。 */
export function assetsLineOf(roles: readonly TaskAssetRole[]): string {
  return `素材：${roles.map((role) => ASSET_KIND_LABELS[role]).join(" + ")}`;
}

/**
 * 四条用途的提示词模板。
 *
 * 模板只写「这条用途怎么加工」与成品规格，段本身要做的事由 `STAGE_KEY_ACTIONS` 提供：
 * 同一用途的四段共用同一份模板，具体差异在段动作上。
 */
export const PURPOSE_PATHS: Record<TaskPurpose, PurposePath> = {
  // 贴图合成：图案源图贴到场景底图上。一次上游调用只带一张原图（ADR 0008），
  // 带的是图案源图（图案不能被重画），场景底图与场景风格以文字进提示词。
  compose: {
    inputs: TASK_PURPOSE_SLOTS.compose,
    prompt: (params) =>
      [
        "把图案源图贴到场景底图上：图案跟随场景的透视与布料垂坠起褶，不扭曲物体结构，图案不浮在表面",
        specLineOf(params),
        params.sceneStyle ? `场景风格：${params.sceneStyle}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
  },
  // 白底处理：抹掉印花与杂物，底转纯白，织物本身不能跟着一起糊掉。
  white: {
    inputs: TASK_PURPOSE_SLOTS.white,
    prompt: (params) =>
      [
        "抹掉原有印花、水印与杂物并转成纯白底：保留织物纹理与褶皱，产品边缘干净，不出现一片糊块",
        specLineOf(params),
      ].join("\n"),
  },
  // 四方连续：四边对花，平铺处理在 `tiling.ts` 里把首末列 / 首末行折成同一列 / 同一行。
  seamless: {
    inputs: TASK_PURPOSE_SLOTS.seamless,
    prompt: (params) =>
      [
        "把图案做成上下左右都能接上的可平铺图：四边对花，左右两缘的纹样跨边界续接成一朵完整的图，",
        "上下同理，肌理均匀柔和，少用强破碎肌理笔刷",
        specLineOf(params),
      ].join("\n"),
  },
  // 生成场景：按风格生成承载图案的场景图，图案从图案源图取。
  scene: {
    inputs: TASK_PURPOSE_SLOTS.scene,
    prompt: (params) =>
      [
        "按场景风格生成承载图案的场景图（桌布、床品、窗帘等）：图案从图案源图取，",
        "透视贴合、光影统一、垂坠自然、边缘干净",
        specLineOf(params),
        params.sceneStyle ? `场景风格：${params.sceneStyle}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
  },
};

/**
 * 取一条用途路径。用途没登记就报参数错，不回退到某个默认用途——
 * 用途取值以 `task` 模块为准，这里不猜。
 */
export function purposePathOf(purpose: string): PurposePath {
  if (!isKnownPurpose(purpose)) {
    throw AppError.validationFailed("未知的任务用途", { purpose });
  }
  return PURPOSE_PATHS[purpose as TaskPurpose];
}
