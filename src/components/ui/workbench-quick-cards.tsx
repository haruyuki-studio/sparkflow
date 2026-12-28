import Link from "next/link";

import { Icon, type IconName } from "@/components/ui/icons";
import {
  TASK_PURPOSES,
  TASK_PURPOSE_DESCRIPTIONS,
  TASK_PURPOSE_LABELS,
  type TaskPurpose,
} from "@/modules/task/schema";
import { NEW_TASK_WITH_PURPOSE_HREF, WORKBENCH_COPY } from "@/modules/workbench/constants";

/**
 * 四张用途快捷卡（`docs/design/workbench.md` §7.1）。
 *
 * 卡本身就是去新建任务向导的链接，`?purpose=` 让向导第一步直接处于选中态（MUST 2）：
 * 入口只有 1070 已经建好的这一个，不另造路由。栅格 1 → 2（≥720）→ 4（≥1180）列，
 * ≥1180 时卡内竖排。图标映射与向导第一步保持一致，避免同一用途两套图标。
 */
const PURPOSE_ICONS: Record<TaskPurpose, IconName> = {
  compose: "layers",
  white: "eraser",
  seamless: "repeat",
  scene: "scene",
};

export function WorkbenchQuickCards() {
  return (
    <section className="space-y-3" data-testid="workbench-purposes" aria-labelledby="purpose-heading">
      <h2 id="purpose-heading" className="text-heading font-semibold text-ink">
        {WORKBENCH_COPY.purposesTitle}
      </h2>
      <ul className="grid gap-2.5 min-[720px]:grid-cols-2 min-[1180px]:grid-cols-4">
        {TASK_PURPOSES.map((purpose) => (
          <li key={purpose}>
            <Link
              href={`${NEW_TASK_WITH_PURPOSE_HREF}${purpose}`}
              className="flex h-full items-center gap-3 rounded-md border border-line bg-panel p-3 transition-colors hover:border-line-strong hover:bg-soft min-[1180px]:flex-col min-[1180px]:items-start"
              data-testid={`quick-card-${purpose}`}
            >
              <span
                aria-hidden="true"
                className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-md bg-soft text-ink-secondary"
              >
                <Icon name={PURPOSE_ICONS[purpose]} />
              </span>
              <span className="block min-w-0 space-y-0.5">
                <span className="block text-label font-semibold text-ink">
                  {TASK_PURPOSE_LABELS[purpose]}
                </span>
                <span className="block text-caption text-ink-tertiary">
                  {TASK_PURPOSE_DESCRIPTIONS[purpose]}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
