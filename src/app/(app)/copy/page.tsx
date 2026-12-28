import Link from "next/link";

import { CopyBlocks } from "@/components/copy/CopyBlocks";
import { thumbnailStyle } from "@/components/tasks/task-thumbnail";
import { CopyGenerateButton } from "@/components/ui/copy-generate-button";
import { COPY_PAGE_COPY } from "@/components/ui/copy-page-copy";
import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { TEXT_LINK_CLASS, noticeClass } from "@/components/ui/styles";
import { formatDateTime } from "@/lib/format";
import { listCopyDocEntries, type CopyDocEntryView } from "@/modules/copy/service";

/**
 * 文案（`docs/prd/06-copy.md`，`docs/design/workbench.md` §7.6）。
 *
 * 已完成任务逐条列出：头部一行给缩略图、标题、类型 · 比例 · 材质 · 时间与「查看任务」，
 * 正文是四块文案。清单由文案模块的 `listCopyDocEntries` 给出（只含 `done` 任务，
 * `review` 与失败任务不在这页，MUST 4），本页不改那个模块，只负责呈现。
 *
 * 「复制全部」由 `CopyBlocks` 提供：它与四块文案用的是同一份 `allText`，
 * 头部再放一个按钮只会多一个出口（MUST 3 要求复制即原文）。
 * 生成中或上次生成失败时只写状态与原因，不渲染任何半份文案；失败原因旁边才是重试入口（MUST 6）。
 */
export const dynamic = "force-dynamic";

export default async function CopyPage() {
  const entries = await listCopyDocEntries();

  return (
    <div className="space-y-4" data-testid="copy-page">
      <h1 className="sr-only">{COPY_PAGE_COPY.title}</h1>

      {entries.length === 0 ? (
        <EmptyState message={COPY_PAGE_COPY.empty} />
      ) : (
        <ul className="space-y-3" data-testid="copy-list">
          {entries.map((entry) => (
            <li key={entry.taskId}>
              <CopyEntry entry={entry} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CopyEntry({ entry }: { entry: CopyDocEntryView }) {
  const meta = [entry.purposeLabel, ...entry.params, formatDateTime(entry.updatedAt)].join(" · ");
  const failed = entry.job?.status === "failed";

  return (
    <Panel padded={false} testId="copy-entry">
      <div className="flex items-center gap-3 border-b border-line px-3.5 py-2.5">
        <span
          aria-hidden="true"
          className="aspect-[4/3] w-[56px] shrink-0 rounded-sm border border-line bg-soft"
          style={thumbnailStyle(entry.thumbnailUrl, null)}
        />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="truncate text-label font-semibold text-ink">{entry.title}</p>
          <p className="truncate text-caption text-ink-tertiary">{meta}</p>
        </div>
        <Link
          href={`/tasks/${entry.taskId}`}
          className={`${TEXT_LINK_CLASS} shrink-0 text-footnote`}
          data-testid="copy-view-task"
        >
          {COPY_PAGE_COPY.viewTask}
        </Link>
      </div>

      <div className="space-y-3 p-3.5">
        {entry.doc ? (
          <CopyBlocks blocks={entry.blocks} allText={entry.allText} />
        ) : (
          <>
            {failed ? (
              <div className={noticeClass("danger")} data-testid="copy-failed">
                <p>{entry.job?.message || COPY_PAGE_COPY.failedFallback}</p>
                <p className="mt-1 text-footnote">{COPY_PAGE_COPY.failedNextStep}</p>
              </div>
            ) : null}
            <CopyGenerateButton
              taskId={entry.taskId}
              job={entry.job}
              label={failed ? COPY_PAGE_COPY.regenerate : undefined}
            />
          </>
        )}
      </div>
    </Panel>
  );
}
