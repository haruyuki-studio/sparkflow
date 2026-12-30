/**
 * 进度与状态的纯计算：界面显示 n/4、日志截断、任务状态派生都在这里（单测覆盖）。
 *
 * 阶段是状态源，任务状态由阶段派生（PRD MUST NOT：不得把执行状态写到任务上
 * 再反向派生阶段状态）。所以这里只做「阶段 → 进度」「执行 → 任务状态」两个换算。
 */
import type { TaskStatus } from "@/modules/task/schema";
import { MAX_STAGE_LOG_LENGTH, STAGE_TOTAL, type RunStatus } from "./constants";

export interface StageProgressInput {
  key: string;
  name: string;
  status: string;
  log: string | null;
  error: unknown;
}

export interface RunProgress {
  /** 已完成的段数。 */
  done: number;
  /** 总段数，恒为 4。 */
  total: number;
  /** 0–100 的整数百分比，界面进度条用它。 */
  percent: number;
  /** 正在进行的段序号；没有在跑时为下一个待跑段的序号；全部结束为 total。 */
  currentIndex: number;
  currentKey: string | null;
  currentName: string | null;
  /** 所有段都进了终态（done 或 failed）。 */
  finished: boolean;
  /** 失败段的序号，没有失败为 null。 */
  failedIndex: number | null;
}

/** 下一个待跑的段序号：有段在跑就是它，否则是第一个 pending，全跑完为 null。 */
export function nextStageIndex(stages: readonly StageProgressInput[]): number | null {
  const running = stages.findIndex((stage) => stage.status === "running");
  if (running >= 0) {
    return running;
  }
  const pending = stages.findIndex((stage) => stage.status === "pending");
  return pending >= 0 ? pending : null;
}

/**
 * 一次执行的进度快照。
 *
 * `done` 只数 `done` 的段：失败的段不算完成，界面上的 n/4 不能因为失败而虚高。
 */
export function summarizeProgress(stages: readonly StageProgressInput[]): RunProgress {
  const total = stages.length > 0 ? stages.length : STAGE_TOTAL;
  const done = stages.filter((stage) => stage.status === "done").length;
  const failedIndex = stages.findIndex((stage) => stage.status === "failed");
  const settled = stages.filter((stage) => stage.status === "done" || stage.status === "failed").length;
  const next = nextStageIndex(stages);
  const current = next === null ? null : stages[next];

  return {
    done,
    total,
    percent: Math.round((done / total) * 100),
    currentIndex: next ?? stages.length,
    currentKey: current?.key ?? null,
    currentName: current?.name ?? null,
    finished: settled === stages.length,
    failedIndex: failedIndex >= 0 ? failedIndex : null,
  };
}

/**
 * 一行日志的收束：压掉换行与多余空白，超长截断。
 *
 * `run_stage.log` 是界面上的单行，上游报文里带换行或超长都会把版式捅破，
 * 所以在写库之前就收成一行。
 */
export function truncateStageLog(text: string, maxLength: number = MAX_STAGE_LOG_LENGTH): string {
  const single = text.replace(/\s+/g, " ").trim();
  if (single.length <= maxLength) {
    return single;
  }
  return `${single.slice(0, Math.max(0, maxLength - 1))}…`;
}

/**
 * 由一次执行的状态派生任务状态（docs/architecture.md「执行」）。
 *
 * 四段完成 → `review`（自检全通过的直通 `done` 由校验模块接管，1074）；
 * 任一阶段失败 → `failed`；其余时间任务停在 `running`。
 */
export function taskStatusForRun(status: RunStatus): TaskStatus {
  if (status === "done") {
    return "review";
  }
  if (status === "failed") {
    return "failed";
  }
  return "running";
}

/** 执行是否还在跑：排队与执行中都算，落定或没有执行不算。 */
export function isActiveRunStatus(status: string | null): status is "pending" | "running" {
  return status === "pending" || status === "running";
}

/**
 * 详情页显示的任务状态（MKACG-1104）。
 *
 * 草稿任务刚被「开始执行」入队、worker 还没认领时，库里 `task.status` 还是 `draft`，
 * 而状态已经由最新一次执行派生为进行中（PRD MUST 5）。这里按最新执行的活跃态补上这一档，
 * 让徽章显示进行中、动作条不再留「开始执行」，避免在跑的执行被再次发起顶掉。
 */
export function taskStatusWithRun(
  taskStatus: string,
  latestRunStatus: string | null,
): string {
  if (taskStatus !== "draft" || !isActiveRunStatus(latestRunStatus)) {
    return taskStatus;
  }
  return taskStatusForRun(latestRunStatus);
}
