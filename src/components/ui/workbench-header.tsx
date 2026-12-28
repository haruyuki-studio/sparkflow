import Link from "next/link";

import { PAGE_TITLE_CLASS } from "@/components/ui/styles";
import { WORKBENCH_COPY } from "@/modules/workbench/constants";
import type { WorkbenchStat } from "@/modules/workbench/overview";

/**
 * 工作台页头：eyebrow + 页面标题 + 四项统计（`docs/design/workbench.md` §7.1）。
 *
 * 统计块整块是个链接（docs/prd/01 MAY）：数字与点进去看到的列表条数必须一致，
 * 数字本身来自跟列表同一份查询（见 `src/modules/workbench/service.ts`）。
 * 计数为 0 也照常显示 —— 「0 不渲染」只针对侧栏的计数徽标（MUST 4）。
 */
export interface WorkbenchHeaderProps {
  stats: WorkbenchStat[];
}

export function WorkbenchHeader({ stats }: WorkbenchHeaderProps) {
  return (
    <header className="space-y-4" data-testid="workbench-header">
      <div className="space-y-1">
        <p className="text-caption font-medium tracking-[0.08em] text-ink-tertiary">
          {WORKBENCH_COPY.eyebrow}
        </p>
        <h1 className={PAGE_TITLE_CLASS}>{WORKBENCH_COPY.title}</h1>
      </div>
      <ul className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4" data-testid="workbench-stats">
        {stats.map((stat) => (
          <li key={stat.key}>
            <Link
              href={stat.href}
              className="block rounded-md border border-line bg-panel p-3 transition-colors hover:border-line-strong hover:bg-soft"
              data-testid={`stat-${stat.key}`}
            >
              <span className="block text-caption text-ink-secondary">{stat.label}</span>
              <span
                className="block text-stat font-bold tabular-nums text-ink"
                data-testid={`stat-value-${stat.key}`}
              >
                {stat.value}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </header>
  );
}
