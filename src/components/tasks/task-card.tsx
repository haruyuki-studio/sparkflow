import Link from "next/link";

import { Pill, type PillTone } from "@/components/ui/Pill";
import { KIND_TAG_CLASS } from "@/components/ui/styles";
import { formatDateTime } from "@/lib/format";
import { outputSizeTextOf, type TaskPurpose, type TaskStatus } from "@/modules/task/schema";
import type { TaskView } from "@/modules/task/service";

import { thumbnailStyle } from "./task-thumbnail";

/**
 * 任务卡（`docs/design/workbench.md` §7.3）：缩略图 + 标题 + 状态 + 类型标签 + 参数 meta，
 * 右端是最后更新时间与「查看」。
 *
 * 状态到颜色只在这里映射一次（`Pill` 只认 tone，不认业务状态），
 * 失败态用 `bad`，与状态色四档对齐（§3.4）。
 */
const PILL_TONES: Record<TaskStatus, PillTone> = {
  draft: "draft",
  running: "running",
  review: "review",
  done: "done",
  failed: "bad",
};

export interface TaskCardProps {
  task: TaskView;
}

export function TaskCard({ task }: TaskCardProps) {
  const meta = [
    task.ratio,
    task.material,
    task.outputSize ? outputSizeTextOf(task.outputSize) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <li className="flex items-center gap-3 rounded-lg border border-line bg-panel p-3 shadow-card">
      <div
        aria-hidden="true"
        data-testid="task-thumb"
        className="aspect-[4/3] w-[72px] shrink-0 rounded-sm border border-line bg-soft min-[720px]:w-[92px]"
        style={thumbnailStyle(task.assets[0]?.imageUrl, task.purpose as TaskPurpose)}
      />

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-label font-semibold text-ink">{task.title}</p>
          <Pill tone={PILL_TONES[task.status as TaskStatus] ?? "neutral"}>{task.statusLabel}</Pill>
          <span className={KIND_TAG_CLASS}>{task.purposeLabel}</span>
        </div>
        <p className="text-meta text-ink-tertiary">{meta || "—"}</p>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-meta text-ink-tertiary">{formatDateTime(task.updatedAt)}</span>
        {/* 详情页归 MKACG-1076；本节点只给入口，地址按列表路由约定写死。 */}
        <Link
          href={`/tasks/${task.id}`}
          className="text-label font-semibold text-accent-strong transition-colors hover:text-accent-deep"
        >
          查看
        </Link>
      </div>
    </li>
  );
}
