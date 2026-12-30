/**
 * 从向导输入生成待落库的任务草稿（docs/prd/03-tasks.md MUST 4：参数在创建时固化）。
 *
 * 标题从用途与主素材名派生，不让客户端另传一份：同一件事只留一个来源，
 * 素材名改了标题跟着改，不会出现「标题说贴图合成、实际是白底处理」这种不一致。
 */
import {
  TASK_PURPOSE_LABELS,
  TASK_SCENE_STYLE_PURPOSES,
  type CreateTaskInput,
  type TaskAssetRole,
  type TaskPurpose,
} from "./schema";
import { requiredSlots } from "./slots";

/** 校验过类型的素材事实：`role` 与 `kind` 已确认一致。 */
export interface TaskAssetFacts {
  role: TaskAssetRole;
  assetId: string;
  name: string;
  kind: string;
}

export interface TaskDraft {
  title: string;
  purpose: TaskPurpose;
  ratio: string;
  material: string;
  outputSize: string;
  sceneStyle: string | null;
  category: string;
  surface: string | null;
  unifyLight: boolean;
}

/**
 * 任务名取「用途 · 主素材名」，主素材是这个用途的第一个槽位。
 *
 * 贴图合成取图案源图而不是场景底图：图案是任务的来由，场景只是它被放进去的地方。
 */
export function deriveTaskTitle(
  purpose: TaskPurpose,
  assets: readonly TaskAssetFacts[],
): string {
  const primaryRole = requiredSlots(purpose)[0];
  const primary = assets.find((asset) => asset.role === primaryRole);
  return primary
    ? `${TASK_PURPOSE_LABELS[purpose]} · ${primary.name}`
    : TASK_PURPOSE_LABELS[purpose];
}

/**
/**
 * 固化参数：没有场景风格 / 承载物参数的用途把这两项落成 null，
 * 免得任务详情里出现一条与用途无关的「场景风格」或「承载物」。
 */
export function buildTaskDraft(
  input: CreateTaskInput,
  assets: readonly TaskAssetFacts[],
): TaskDraft {
  const hasSceneParams = TASK_SCENE_STYLE_PURPOSES.includes(input.purpose);
  const sceneStyle = hasSceneParams ? (input.sceneStyle ?? null) : null;
  const surface = hasSceneParams ? (input.surface ?? null) : null;

  return {
    title: deriveTaskTitle(input.purpose, assets),
    purpose: input.purpose,
    ratio: input.ratio,
    material: input.material,
    outputSize: input.outputSize,
    sceneStyle,
    category: input.category,
    surface,
    unifyLight: input.unifyLight,
  };
}
