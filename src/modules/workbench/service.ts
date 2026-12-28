/**
 * 工作台概览的取数（docs/prd/01-workbench.md「数据与接口」GET /api/workbench）。
 *
 * 一次取数返回整页需要的东西：四项统计、待校验任务行、进行中任务行、最近成品。
 * 统计与列表来自同一份任务列表，两套查询迟早对不上（MUST 1）。
 *
 * 数据一律走别的模块的 service：任务查 `task` 模块、素材查 `asset` 模块、
 * 执行进度与成品图查 `pipeline` 模块（AGENTS.md 硬性规则 2、10）。
 */
import { listAssets } from "@/modules/asset/service";
import type { RunProgress } from "@/modules/pipeline/progress";
import { listRuns } from "@/modules/pipeline/service";
import { readSettingValues } from "@/modules/setting/service";
import type { TaskPurpose } from "@/modules/task/schema";
import { listTasks, type TaskView } from "@/modules/task/service";

import { WORKBENCH_RECENT_LIMIT } from "./constants";
import {
  buildWorkbenchStats,
  newestArtifactUrl,
  promoNoticeVisible,
  recentArtifactCards,
  type ArtifactCandidate,
  type RecentArtifactCard,
  type WorkbenchStat,
} from "./overview";

/** 一条任务行：待校验与进行中两列共用的最小信息。 */
export interface WorkbenchTaskRow {
  id: string;
  title: string;
  purposeLabel: string;
  updatedAt: string;
}

export interface WorkbenchRunningRow extends WorkbenchTaskRow {
  /** 当前执行的阶段进度；还没有执行记录时是 null，界面按 0 处理。 */
  progress: RunProgress | null;
}

export interface WorkbenchOverview {
  stats: WorkbenchStat[];
  review: WorkbenchTaskRow[];
  running: WorkbenchRunningRow[];
  recent: RecentArtifactCard[];
  /** 大促提醒是否渲染（功能开关 `promoNotice`）。 */
  promoNotice: boolean;
}

function toRow(task: TaskView): WorkbenchTaskRow {
  return {
    id: task.id,
    title: task.title,
    purposeLabel: task.purposeLabel,
    updatedAt: task.updatedAt,
  };
}

async function toRunningRow(task: TaskView): Promise<WorkbenchRunningRow> {
  // 进行中只看当前这次执行：attempt 倒序的第一条就是正在跑的那次。
  const runs = await listRuns(task.id);
  return { ...toRow(task), progress: runs[0]?.progress ?? null };
}

async function toArtifactCandidate(task: TaskView): Promise<ArtifactCandidate> {
  return {
    taskId: task.id,
    title: task.title,
    purpose: task.purpose as TaskPurpose,
    updatedAt: task.updatedAt,
    imageUrl: newestArtifactUrl(await listRuns(task.id)),
  };
}

export async function getWorkbenchOverview(): Promise<WorkbenchOverview> {
  const [tasks, assets, values] = await Promise.all([
    listTasks(),
    listAssets(),
    readSettingValues(),
  ]);

  const review = tasks.filter((task) => task.status === "review");
  const running = tasks.filter((task) => task.status === "running");
  const done = tasks.filter((task) => task.status === "done");

  const [runningRows, recent] = await Promise.all([
    Promise.all(running.map(toRunningRow)),
    // 只给最近的 8 个已完成任务查执行记录：更早的成品不会上首页。
    Promise.all(done.slice(0, WORKBENCH_RECENT_LIMIT).map(toArtifactCandidate)),
  ]);

  return {
    stats: buildWorkbenchStats({
      review: review.length,
      running: running.length,
      assets: assets.length,
      done: done.length,
    }),
    review: review.map(toRow),
    running: runningRows,
    recent: recentArtifactCards(recent),
    promoNotice: promoNoticeVisible(values),
  };
}
