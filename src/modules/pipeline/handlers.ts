/**
 * 四段的默认处理器：`read` 读素材，中间段出图，`selfcheck`/`seamcheck` 只做落盘前预检，
 * `emit` 交出成品图（落盘由 worker 做，见 `artifact.ts`）。
 *
 * 每条用途走 `paths.ts` 里的一条路径：输入素材组合、提示词模板、参数映射与输出规格都从
 * 那张表取，这里只按段的 key 组织「读素材 / 出图 / 预检 / 交成品」四类动作。
 * 四方连续的 `tile` 段出图后再折一次首末列（`tiling.ts`），成品才是真的可平铺图。
 * `selfcheck` / `seamcheck` 不写 `check_result`、不占五项自检的名额（PRD MUST 9）：
 * 它们是落盘前的预检，只写自己这一段的日志。
 */
import { StageError } from "@/lib/job-failure";
import { ASSET_KIND_LABELS, type AssetKind } from "@/modules/asset/schema";
import { getAsset, readAssetFile } from "@/modules/asset/service";
import { compressForReferenceImage, readImageDimensions } from "@/modules/gateway/compress";
import type { GenerateImageInput, ImageGenerator } from "@/modules/gateway/image-types";
import { resolveImageGenerator } from "@/modules/gateway/service";
import { TASK_PURPOSE_LABELS, type TaskPurpose } from "@/modules/task/schema";
import { describeSeam, type SeamVerdict } from "@/modules/validation/seam";
import { measureSeamOf } from "@/modules/validation/service";
import { PIPELINE_ERROR_CODES, type StageKey } from "./constants";
import { assetsLineOf, outputSpecOf, promptParamsOf, purposePathOf } from "./paths";
import type { StagePlanEntry } from "./plan";
import type { PipelineTaskSnapshot } from "./store";
import { makeTileable } from "./tiling";

/** 一段产出的图片：字节加尺寸，落盘前不再回读。 */
export interface StageImage {
  bytes: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
}

/** `read` 段读出来的一份素材。 */
export interface AssetImage {
  assetId: string;
  role: string;
  label: string;
  bytes: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

export interface PipelineAssets {
  /** 角色（`motif` / `scene` / `white`）→ 素材。 */
  byRole: Record<string, AssetImage>;
  /** 这次执行必须有的那一份，中间段拿它当第一张输入。 */
  primary: AssetImage;
}

/** 段与段之间传的东西：素材、当前图、折边前的原图与已经量好的接缝落差。 */
export interface PipelineState {
  assets: PipelineAssets | null;
  image: StageImage | null;
  /**
   * 折边之前的成品图（`tile` 段的上游原图）。
   * 接缝落差只能在这张图上量：折过首末列的图首末列逐像素相同，落差恒为 0（MKACG-1089）。
   */
  preFoldImage: StageImage | null;
  /** `seamcheck` 量出来的接缝落差；判定阶段直接落库这一份，不重算。 */
  seam: SeamVerdict | null;
}

export interface StageContext {
  task: PipelineTaskSnapshot;
  run: { id: string; attempt: number };
  stage: StagePlanEntry;
  state: PipelineState;
  /** 本段的超时信号：worker 判超时后中止，上游请求跟着停，不白耗一次生成额度。 */
  signal?: AbortSignal;
}

export interface StageOutcome {
  /** 写进 `run_stage.log` 的一行；worker 负责压成一行并截断。 */
  log: string;
  /** 这一段产出的图；没有出图的段省略。 */
  image?: StageImage;
  /** 素材只在 `read` 段补齐。 */
  assets?: PipelineAssets;
  /** 折边之前的原图，只有 `tile` 段给：接缝落差要在这张图上量。 */
  preFoldImage?: StageImage;
  /** 这一版量出来的接缝落差，只有 `seamcheck` 段给。 */
  seam?: SeamVerdict;
}

export type StageHandler = (context: StageContext) => Promise<StageOutcome>;

/** 十段的处理器表：`PURPOSE_STAGE_KEYS` 里出现的 key 都必须有实现。 */
export type StageHandlers = Record<StageKey, StageHandler>;

export interface StageHandlerDeps {
  /** 读素材，默认走素材 service + 磁盘。 */
  loadAssets?: (task: PipelineTaskSnapshot) => Promise<PipelineAssets>;
  /** 取出图器，默认按环境与当前网关配置解析；每次用到都重新解析，不缓存。 */
  getGenerator?: () => Promise<ImageGenerator>;
  /** 折首末列成可平铺图，默认走 `tiling.ts`；用例注入替身可以跳过真实像素运算。 */
  makeTileable?: (image: StageImage) => Promise<StageImage>;
}

/**
 * 拼提示词要用到的事实：标题、用途与任务上固化的参数。
 *
 * 任务快照（worker 认领执行时读出来的）与任务读模型（详情页与提示词接口）都有这些字段，
 * 提示词不读素材 id，所以不要求整个 `PipelineTaskSnapshot`：两种来源共用同一份拼法，
 * 界面回显的就是执行时发给上游的那一份（MKACG-1095）。
 */
export type PromptFacts = Omit<PipelineTaskSnapshot, "id" | "assetIds" | "unifyLight"> & {
  /** 任务读模型里这一列可能没填过，按「不统一光影」处理。 */
  unifyLight: boolean | null;
};

/**
 * 一段的提示词：段要做什么 + 这条用途的加工要求与成品规格 + 这次用到的素材。
 *
 * 加工要求来自 `paths.ts` 的模板，规格来自任务上固化的参数（AC-03-4）：
 * 直接读任务上的值，不去查设置页或当前默认值——同一任务重做时输入保持一致。
 */
export function buildStagePrompt(task: PromptFacts, stage: StagePlanEntry): string {
  const params = promptParamsOf({ ...task, unifyLight: task.unifyLight ?? false });
  const purposeLabel = TASK_PURPOSE_LABELS[task.purpose as TaskPurpose] ?? task.purpose;
  const lines = [
    stage.action,
    purposePathOf(task.purpose).prompt(params),
    `任务：${task.title}`,
    `用途：${purposeLabel}`,
    assetsLineOf(params.roles),
  ];
  if (params.unifyLight) {
    lines.push("统一主光方向与色温");
  }
  return lines.join("\n");
}

/**
 * 读任务挂的素材：走素材 service 的 `readAssetFile` 拿字节（磁盘路径由素材模块自己解析）。
 * 组合里的每一份缺失、或者文件解不开，都在这里当场失败并说清缺哪一份。
 */
export async function loadTaskAssets(task: PipelineTaskSnapshot): Promise<PipelineAssets> {
  // 输入组合以用途路径为准，主素材是组合里的第一项（贴图合成 = 图案源图）。
  const inputs = purposePathOf(task.purpose).inputs;
  const byRole: Record<string, AssetImage> = {};

  for (const [role, assetId] of Object.entries(task.assetIds)) {
    const view = await getAsset(assetId);
    const { bytes } = await readAssetFile(assetId);
    const dimensions = await readDimensionsOrFail(bytes, view.name);
    byRole[role] = {
      assetId,
      role,
      label: view.name,
      bytes,
      mimeType: view.mimeType,
      width: dimensions.width,
      height: dimensions.height,
    };
  }

  // 组合里每一份都得在：缺一份就当场失败并点名缺哪份，而不是少带一张图闷头跑上游。
  for (const role of inputs) {
    if (!byRole[role]) {
      throw new StageError(
        PIPELINE_ERROR_CODES.stageFailed,
        `这个任务还没有选择${ASSET_KIND_LABELS[role]}，请回到上一步补上`,
      );
    }
  }

  return { byRole, primary: byRole[inputs[0]] };
}

async function readDimensionsOrFail(
  bytes: Buffer,
  name: string,
): Promise<{ width: number; height: number }> {
  try {
    return await readImageDimensions(bytes);
  } catch (error) {
    throw new StageError(PIPELINE_ERROR_CODES.stageFailed, `素材「${name}」无法解码，请重新上传`, {
      cause: error,
    });
  }
}

/** 一行里说清读到了什么：界面只有一行位置，报类型与尺寸比报 id 有用。 */
function describeAssets(assets: PipelineAssets): string {
  return Object.values(assets.byRole)
    .map((asset) => `${ASSET_KIND_LABELS[asset.role as AssetKind] ?? asset.role} ${asset.width}×${asset.height}`)
    .join("、");
}

/**
 * 默认处理器表。每一段都独立成败：抛错就是这一段失败，后面的段不再开始（PRD MUST 1）。
 */
export function createStageHandlers(deps: StageHandlerDeps = {}): StageHandlers {
  const loadAssets = deps.loadAssets ?? loadTaskAssets;

  // 每次用到都重新解析：网关在设置页改了名称、地址或密钥，下一次执行就生效
  // （docs/prd/07-settings.md：取最近更新的那条）。失败也不要缓存 ——
  // 用户刚配好网关就重试时必须能走通，而不是等进程重启。
  const getGenerator = deps.getGenerator ?? (() => resolveImageGenerator());

  const tileable = deps.makeTileable ?? makeTileable;
  /** 中间段的共同动作：以上一段的图（或首段素材）为原图，按提示词重绘。 */
  async function repaint(context: StageContext): Promise<StageImage> {
    const source = context.state.image ?? context.state.assets?.primary;
    if (!source) {
      throw new StageError(PIPELINE_ERROR_CODES.stageFailed, "读取素材这一段没有产出图片，无法继续");
    }

    const generator = await getGenerator();
    const input: GenerateImageInput = {
      prompt: buildStagePrompt(context.task, context.stage),
      image: await compressForReferenceImage(source.bytes),
      size: outputSpecOf(context.task).size,
      model: null,
    };
    const [generated] = await generator.generate(input, { signal: context.signal });
    if (!generated) {
      throw new StageError(PIPELINE_ERROR_CODES.upstreamFailed, "上游没有返回成品图，请稍后重试");
    }

    return {
      bytes: generated.bytes,
      mimeType: generated.mimeType,
      width: generated.width ?? null,
      height: generated.height ?? null,
    };
  }

  /** 落盘前预检：要检查的图得先存在。具体判定归后续节点，这里不写 `check_result`。 */
  function requireImage(context: StageContext): StageImage {
    if (!context.state.image) {
      throw new StageError(PIPELINE_ERROR_CODES.stageFailed, "没有可检查的图片，这一版没有生成成功");
    }
    return context.state.image;
  }

  /** 中间段的共同动作：以上一段的图（或首段素材）为原图重绘一张交出去。 */
  const imageStage: StageHandler = async (context) => ({
    log: context.stage.logHint,
    image: await repaint(context),
  });

  /**
   * 四方连续：出图之后再折一次首末列与首末行，成品才是真的能平铺的图。
   * 折的只是边缘一条窄带，图中间的内容不动（`tiling.ts`）。
   *
   * 折边前的原图一并交出去：折过的图首末列逐像素相同，接缝落差只能在这张原图上量。
   */
  const tileStage: StageHandler = async (context) => {
    const raw = await repaint(context);
    return { log: context.stage.logHint, image: await tileable(raw), preFoldImage: raw };
  };

  return {
    read: async (context) => {
      const assets = await loadAssets(context.task);
      return { assets, log: `${context.stage.logHint}（${describeAssets(assets)}）` };
    },
    compose: imageStage,
    weave: imageStage,
    fiber: imageStage,
    tile: tileStage,
    scene: imageStage,
    enlight: imageStage,
    selfcheck: async (context) => {
      requireImage(context);
      return { log: context.stage.logHint };
    },
    /**
     * 接缝自检：量折边**之前**那张原图的落差，把数值写进这一段的日志。
     *
     * 阈值只是质量信号：达到阈值记为未通过、由五项自检的「接缝连续」带出原因，
     * 成品图照样落盘、下载按钮照样可点（MKACG-1089）。
     */
    seamcheck: async (context) => {
      const image = context.state.preFoldImage ?? requireImage(context);
      const seam = await measureSeamOf(image.bytes);
      return { log: `${context.stage.logHint}（${describeSeam(seam)}）`, seam };
    },
    emit: async (context) => ({
      log: context.stage.logHint,
      // 成品图就是当前这一版；落盘由 worker 做，处理器不碰磁盘与 `artifact` 表。
      image: requireImage(context),
    }),
  };
}
