import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { TEXT_LINK_CLASS } from "@/components/ui/styles";
import { WORKBENCH_COPY } from "@/modules/workbench/constants";
import type { WorkbenchRunningRow, WorkbenchTaskRow } from "@/modules/workbench/service";

/**
 * 待校验与进行中双栏（`docs/design/workbench.md` §7.1）。
 *
 * 待校验排在前面：窄屏上下堆叠时人先接手、再看进展（MUST 3）。
 * 两列各自空着时给各自空态，不放演示数字与占位图（MUST NOT）。
 */
export interface WorkbenchTaskPanelsProps {
  review: WorkbenchTaskRow[];
  running: WorkbenchRunningRow[];
}

export function WorkbenchTaskPanels({ review, running }: WorkbenchTaskPanelsProps) {
  return (
    <div className="grid gap-4 min-[720px]:grid-cols-[1.15fr_0.85fr]" data-testid="workbench-columns">
      <Panel title={WORKBENCH_COPY.reviewTitle} padded={false} testId="review-panel">
        {review.length === 0 ? (
          <div className="p-3.5">
            <EmptyState message={WORKBENCH_COPY.reviewEmpty} />
          </div>
        ) : (
          <ul className="divide-y divide-line" data-testid="review-list">
            {review.map((row) => (
              <li key={row.id} className="flex items-center gap-3 p-3.5" data-testid="review-row">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate text-label font-semibold text-ink">{row.title}</p>
                  <p className="text-caption text-ink-tertiary">{row.purposeLabel}</p>
                </div>
                <Link
                  href={`/tasks/${row.id}`}
                  className={TEXT_LINK_CLASS}
                  data-testid="review-action"
                >
                  {WORKBENCH_COPY.reviewAction}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={WORKBENCH_COPY.runningTitle} padded={false} testId="running-panel">
        {running.length === 0 ? (
          <div className="p-3.5">
            <EmptyState message={WORKBENCH_COPY.runningEmpty} />
          </div>
        ) : (
          <ul className="divide-y divide-line" data-testid="running-list">
            {running.map((row) => (
              <RunningRow key={row.id} row={row} />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

/** 进度条宽度取当前执行已完成的阶段占比；还没有执行记录时按 0 显示。 */
function RunningRow({ row }: { row: WorkbenchRunningRow }) {
  const done = row.progress?.done ?? 0;
  const total = row.progress?.total ?? 0;
  const percent = row.progress?.percent ?? 0;

  return (
    <li className="space-y-2 p-3.5" data-testid="running-row">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="truncate text-label font-semibold text-ink">{row.title}</p>
          <p className="text-caption text-ink-tertiary">
            {row.purposeLabel}
            {row.progress?.currentName ? ` · ${row.progress.currentName}` : ""}
          </p>
        </div>
        <span className="shrink-0 text-meta tabular-nums text-ink-tertiary">
          第 {done}/{total} 步
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-soft"
        role="progressbar"
        aria-label={`${row.title} 执行进度`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        data-testid="task-progress"
        data-progress-done={done}
        data-progress-total={total}
      >
        <div
          className="h-full rounded-full bg-accent-strong transition-[width] duration-bar"
          style={{ width: `${percent}%` }}
          data-testid="task-progress-bar"
        />
      </div>
    </li>
  );
}
