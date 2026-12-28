import Link from "next/link";

import { thumbnailStyle } from "@/components/tasks/task-thumbnail";
import { Panel } from "@/components/ui/Panel";
import { TEXT_LINK_CLASS } from "@/components/ui/styles";
import { WORKBENCH_COPY } from "@/modules/workbench/constants";
import type { RecentArtifactCard } from "@/modules/workbench/overview";

/**
 * 最近成品（`docs/prd/01-workbench.md`、`docs/design/workbench.md` §7.1）。
 *
 * 只摆成品图本身：一张 4:3 缩略图加任务标题，点进去看任务详情。
 * 图是 `Run` 的产物，四方连续按 33% 平铺预览，其余用途裁切填满（`thumbnailStyle` 统一处理）。
 * 卡片数量由服务端截到 8 张，这里不再判上限。
 */
export interface WorkbenchRecentArtifactsProps {
  cards: readonly RecentArtifactCard[];
}

export function WorkbenchRecentArtifacts({ cards }: WorkbenchRecentArtifactsProps) {
  return (
    <Panel
      title={WORKBENCH_COPY.recentTitle}
      actions={
        <Link href="/copy" className={`${TEXT_LINK_CLASS} text-footnote`} data-testid="recent-all">
          {WORKBENCH_COPY.recentAll}
        </Link>
      }
      testId="recent-panel"
    >
      {cards.length === 0 ? (
        <p className="text-body text-ink-tertiary" data-testid="recent-empty">
          {WORKBENCH_COPY.recentEmpty}
        </p>
      ) : (
        <ul
          className="grid grid-cols-2 gap-3 min-[720px]:grid-cols-4"
          data-testid="recent-list"
        >
          {cards.map((card) => (
            <li key={card.taskId}>
              <Link
                href={`/tasks/${card.taskId}`}
                className="group block space-y-1.5"
                data-testid="recent-card"
              >
                <span
                  aria-hidden="true"
                  className="block aspect-[4/3] w-full rounded-md border border-line bg-soft"
                  style={thumbnailStyle(card.imageUrl, card.purpose)}
                />
                <span className="block truncate text-footnote text-ink-secondary group-hover:text-ink">
                  {card.title}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
