/**
 * 四段的默认处理器：`read` 读素材，中间段出图，`selfcheck`/`seamcheck` 只做落盘前预检，
 * `emit` 交出成品图（落盘由 worker 做，见 `artifact.ts`）。
 *
 * 处理器是替换点：后续节点在这里换成「每条用途一套参数」的真实路径（输入组合、提示词模板、
 * 参数映射），本节点只保证骨架跑得通、每段成败独立、日志与失败原因可读。
 *
 * `selfcheck` / `seamcheck` 不写 `check_result`、不占五项自检的名额（PRD MUST 9）：
 * 它们是落盘前的预检，只写自己这一段的日志。
 */
import { readFile } from "node:fs/promises";
import { StageError } from "@/lib/job-failure";
import { resolveStoragePath } from "@/lib/storage";
import { ASSET_KIND_LABELS, type AssetKind } from "@/modules/asset/schema";
import { getAsset } from "@/modules/asset/service";
import { compressForReferenceImage, readImageDimensions } from "@/modules/image-generation/compress";
import type { GenerateImageInput, ImageGenerator } from "@/modules/image-generation/adapters/types";
import { resolveImageGenerator } from "@/modules/image-generation/service";
import { TASK_PURPOSE_LABELS, type TaskPurpose } from "@/modules/task/schema";
import { PIPELINE_ERROR_CODES, PURPOSE_PRIMARY_ASSET_ROLE, type StageKey } from "./constants";
import type { StagePlanEntry } from "./plan";
import type { PipelineTaskSnapshot } from "./store";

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

/** 段与段之间传的东西：素材与当前图。 */
export interface PipelineState {
  assets: PipelineAssets | null;
  image: StageImage | null;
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
}

export type StageHandler = (context: StageContext) => Promise<StageOutcome>;

/** 十段的处理器表：`PURPOSE_STAGE_KEYS` 里出现的 key 都必须有实现。 */
export type StageHandlers = Record<StageKey, StageHandler>;

export interface StageHandlerDeps {
  /** 读素材，默认走素材 service + 磁盘。 */
  loadAssets?: (task: PipelineTaskSnapshot) => Promise<PipelineAssets>;
  /** 取出图器，默认按环境与当前网关配置解析；每次用到都重新解析，不缓存。 */
  getGenerator?: () => Promise<ImageGenerator>;
}

/** `8K`、`1024×1024`、`1024x1024` 里只有最后一种能直接当上游尺寸，其余交给上游默认。 */
const OUTPUT_SIZE_PATTERN = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/;

/** 把任务上的输出尺寸解析成上游认的 `宽x高`；解析不出来返回 null（用上游默认）。 */
export function upstreamSizeOf(task: PipelineTaskSnapshot): string | null {
  const matched = task.outputSize ? OUTPUT_SIZE_PATTERN.exec(task.outputSize) : null;
  return matched ? `${matched[1]}x${matched[2]}` : null;
}

/**
 * 一段的提示词：段要做什么 + 任务的固化参数。
 *
 * 参数在创建任务时就固化了（AC-03-4），所以这里直接读任务上的值，
 * 不去查设置页或当前默认值——同一任务重做时输入保持一致。
 */
export function buildStagePrompt(task: PipelineTaskSnapshot, stage: StagePlanEntry): string {
  const purposeLabel =
    TASK_PURPOSE_LABELS[task.purpose as TaskPurpose] ?? task.purpose;
  const lines = [stage.action, `任务：${task.title}`, `用途：${purposeLabel}`];
  if (task.ratio) {
    lines.push(`比例：${task.ratio}`);
  }
  if (task.material) {
    lines.push(`材质：${task.material}`);
  }
  if (task.sceneStyle) {
    lines.push(`场景风格：${task.sceneStyle}`);
  }
  if (task.unifyLight) {
    lines.push("统一主光方向与色温");
  }
  return lines.join("\n");
}

/**
 * 读任务挂的素材：走素材 service 拿 `storageKey`，再按 `UPLOAD_DIR` 解析出磁盘路径读字节。
 * 必填的那一份缺失、或者文件解不开，都在这里当场失败并说清缺什么。
 */
export async function loadTaskAssets(task: PipelineTaskSnapshot): Promise<PipelineAssets> {
  const requiredRole = PURPOSE_PRIMARY_ASSET_ROLE[task.purpose as TaskPurpose];
  const byRole: Record<string, AssetImage> = {};

  for (const [role, assetId] of Object.entries(task.assetIds)) {
    const view = await getAsset(assetId);
    const bytes = await readFile(resolveStoragePath(view.storageKey));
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

  const primary = byRole[requiredRole];
  if (!primary) {
    throw new StageError(
      PIPELINE_ERROR_CODES.stageFailed,
      `这个任务还没有选择${ASSET_KIND_LABELS[requiredRole as AssetKind] ?? "素材"}，请回到上一步补上`,
    );
  }
  return { byRole, primary };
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
      size: upstreamSizeOf(context.task),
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

  const imageStage: StageHandler = async (context) => ({
    log: context.stage.logHint,
    image: await repaint(context),
  });

  return {
    read: async (context) => {
      const assets = await loadAssets(context.task);
      return { assets, log: `${context.stage.logHint}（${describeAssets(assets)}）` };
    },
    compose: imageStage,
    weave: imageStage,
    fiber: imageStage,
    tile: imageStage,
    scene: imageStage,
    enlight: imageStage,
    selfcheck: async (context) => {
      requireImage(context);
      return { log: context.stage.logHint };
    },
    seamcheck: async (context) => {
      requireImage(context);
      return { log: context.stage.logHint };
    },
    emit: async (context) => ({
      log: context.stage.logHint,
      // 成品图就是当前这一版；落盘由 worker 做，处理器不碰磁盘与 `artifact` 表。
      image: requireImage(context),
    }),
  };
}
