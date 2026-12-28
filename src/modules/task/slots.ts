/**
 * 素材槽位规则（docs/prd/03-tasks.md MUST 2、3）。
 *
 * 用途决定需要哪几格素材，槽位名就是素材类型名：贴图合成要图案源图 + 场景底图，
 * 白底处理要白底底图，四方连续与生成场景只要图案源图。规则是纯函数，向导用它决定
 * 「下一步」是否可用，接口用它给出 400 的原因。
 */
import { ASSET_KIND_LABELS } from "@/modules/asset/schema";
import { AppError } from "@/lib/errors";
import { TASK_PURPOSE_SLOTS, type TaskAssetRole, type TaskPurpose } from "./schema";

export function requiredSlots(purpose: TaskPurpose): readonly TaskAssetRole[] {
  return TASK_PURPOSE_SLOTS[purpose];
}

export function slotLabel(role: TaskAssetRole): string {
  return ASSET_KIND_LABELS[role];
}

/** 这个用途还缺哪几格；顺序与 `TASK_PURPOSE_SLOTS` 一致。 */
export function missingSlots(
  purpose: TaskPurpose,
  filledRoles: readonly TaskAssetRole[],
): TaskAssetRole[] {
  const filled = new Set(filledRoles);
  return requiredSlots(purpose).filter((role) => !filled.has(role));
}

/** 接口 400 的提示语：点名这个用途需要哪几种素材（AC-03-3）。 */
export function purposeRequirementMessage(purpose: TaskPurpose): string {
  return `这个用途需要${requiredSlots(purpose).map(slotLabel).join("与")}`;
}

/**
 * 校验一组槽位是否正好配齐这个用途。
 *
 * 缺格、多出别的格、同一格放两张都按「配不齐」处理：`task_asset` 以任务 × 槽位为主键，
 * 同一个槽位本来就只能有一张素材。
 */
export function assertSlotRefs(
  purpose: TaskPurpose,
  refs: readonly { role: TaskAssetRole }[],
): void {
  const roles = refs.map((ref) => ref.role);
  const duplicated = roles.filter((role, index) => roles.indexOf(role) !== index);
  if (duplicated.length > 0) {
    throw AppError.validationFailed(
      `一个槽位只能放一张素材：${duplicated.map(slotLabel).join("、")}`,
      { code: "TASK_ASSET_DUPLICATED", purpose },
    );
  }

  const missing = missingSlots(purpose, roles);
  if (missing.length > 0 || roles.length !== requiredSlots(purpose).length) {
    throw AppError.validationFailed(purposeRequirementMessage(purpose), {
      code: "TASK_ASSET_SLOTS",
      purpose,
      required: requiredSlots(purpose),
    });
  }
}
