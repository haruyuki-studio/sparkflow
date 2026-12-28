/**
 * 工作台概览的纯逻辑（docs/prd/01-workbench.md MUST 1、MUST NOT「不得为工作台单独写一套任务查询」）。
 *
 * 这里只做聚合与截断，不碰数据库：统计、任务行、成品卡都从同一份任务列表算出来，
 * 所以「界面上写 2」与「点进去看到 2 条」不会分叉（MUST 1）。
 */
import type { TaskPurpose } from "@/modules/task/schema";

import {
  WORKBENCH_RECENT_LIMIT,
  WORKBENCH_STATS,
  type WorkbenchStatDef,
  type WorkbenchStatKey,
} from "./constants";

/** 四项统计的取值：由调用方从任务列表与素材列表里数出来。 */
export type WorkbenchCounts = Record<WorkbenchStatKey, number>;

export interface WorkbenchStat extends WorkbenchStatDef {
  value: number;
}

export function buildWorkbenchStats(counts: WorkbenchCounts): WorkbenchStat[] {
  return WORKBENCH_STATS.map((def) => ({ ...def, value: counts[def.key] }));
}

/** 一张成品卡要的事实：任务本身 + 该任务最新一次带成品的执行上的图。 */
export interface ArtifactCandidate {
  taskId: string;
  title: string;
  purpose: TaskPurpose;
  updatedAt: string;
  /** 还没有成品图时是 null —— 这种任务不出卡，也不拿占位图顶替（MUST NOT）。 */
  imageUrl: string | null;
}

export interface RecentArtifactCard extends Omit<ArtifactCandidate, "imageUrl"> {
  imageUrl: string;
}

/**
 * 一次执行里最新的成品图地址。
 *
 * `runs` 已按 attempt 倒序（pipeline 模块的 `listRuns`），所以第一个带成品的执行就是最新的那张。
 */
export function newestArtifactUrl(
  runs: readonly { artifact: { url: string } | null }[],
): string | null {
  for (const run of runs) {
    if (run.artifact) return run.artifact.url;
  }
  return null;
}

/** 最近成品：按任务最近改动倒序，丢掉还没有成品图的，再截到 limit 张。 */
export function recentArtifactCards(
  candidates: readonly ArtifactCandidate[],
  limit: number = WORKBENCH_RECENT_LIMIT,
): RecentArtifactCard[] {
  return candidates
    .filter((candidate) => candidate.imageUrl !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit) as RecentArtifactCard[];
}

/**
 * 大促提醒提示条的开关（docs/prd/01 AC-01-5）。
 *
 * 设置项默认是开（`src/modules/setting/registry.ts`），只有显式关掉才不渲染；
 * 键不存在时按默认开处理，避免设置里还没写过这一项就不显示。
 */
export function promoNoticeVisible(values: Record<string, boolean | string>): boolean {
  return values.promoNotice !== false;
}
