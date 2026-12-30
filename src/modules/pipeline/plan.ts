/**
 * 把用途展开成这次执行要跑的四段（纯函数，单测覆盖）。
 *
 * 段计划是界面、worker、仓库三处的共同口径：界面按它排四行，
 * worker 按它逐段推进，`run_stage` 落盘时按它的 `key` 建行。
 */
import { AppError } from "@/lib/errors";
import {
  PROMPT_PRIMARY_STAGE_KEYS,
  PURPOSE_STAGE_KEYS,
  PURPOSE_STAGE_LOGS,
  STAGE_KEY_ACTIONS,
  STAGE_KEY_LABELS,
  STAGE_KEYS,
  STAGE_TOTAL,
  type StageKey,
} from "./constants";

export interface StagePlanEntry {
  /** 第几段，从 0 起（界面上显示为 n/4）。 */
  index: number;
  key: StageKey;
  /** 与 PRD「每段做什么」的名称列逐字一致。 */
  name: string;
  /** 这段要做的事，同时是喂给出图上游的提示词骨架。 */
  action: string;
  /** 这一段的日志基线：处理器可以追加实际结果，但不为空。 */
  logHint: string;
}

const KNOWN_PURPOSES = Object.keys(PURPOSE_STAGE_KEYS);

export function isKnownPurpose(purpose: string): boolean {
  return KNOWN_PURPOSES.includes(purpose);
}

/**
 * 取用途对应的四段计划。用途不在登记表里就报参数错——
 * 用途的取值以 `task` 模块为准，这里不猜也不回退到某个默认用途。
 */
export function stagePlanOf(purpose: string): StagePlanEntry[] {
  if (!isKnownPurpose(purpose)) {
    throw AppError.validationFailed("未知的任务用途", { purpose });
  }
  const keys = PURPOSE_STAGE_KEYS[purpose as keyof typeof PURPOSE_STAGE_KEYS];
  const logs = PURPOSE_STAGE_LOGS[purpose as keyof typeof PURPOSE_STAGE_LOGS];
  return keys.map((key, index) => ({
    index,
    key,
    name: STAGE_KEY_LABELS[key],
    action: STAGE_KEY_ACTIONS[key],
    logHint: logs[index],
  }));
}

/**
 * 把阶段的读模型排回计划顺序。
 *
 * 数据库不保证行序，`run_stage` 的行又会被反复 UPDATE，查出来的顺序和建行时不一样。
 * 四段池本身有序，而每种用途的计划都是池的子序列，所以按池内位置排序就等于计划顺序。
 */
export function sortByStageOrder<T extends { key: string }>(items: T[]): T[] {
  return items
    .slice()
    .sort((left, right) => stageOrderOf(left.key) - stageOrderOf(right.key));
}

/** 阶段在池内的位置；不认识的 key 排到最后，不影响已登记阶段的相对顺序。 */
function stageOrderOf(key: string): number {
  const index = STAGE_KEYS.indexOf(key as StageKey);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * 提示词面板的显示顺序：这条用途的主段排在最前，其余按计划顺序（MKACG-1095）。
 *
 * 主段登记在 `PROMPT_PRIMARY_STAGE_KEYS`，所以这里只做排序，不判断是哪条用途。
 */
export function promptPanelOrderOf<T extends { key: string }>(
  purpose: string,
  stages: readonly T[],
): T[] {
  const primary = PROMPT_PRIMARY_STAGE_KEYS[purpose as keyof typeof PROMPT_PRIMARY_STAGE_KEYS];
  if (!primary) {
    return stages.slice();
  }
  return [
    ...stages.filter((stage) => stage.key === primary),
    ...stages.filter((stage) => stage.key !== primary),
  ];
}

export { STAGE_TOTAL };
