import { notFound } from "next/navigation";

import { CopyBlocks } from "@/components/copy/CopyBlocks";
import { COPY_PAGE_COPY } from "@/components/ui/copy-page-copy";
import { Panel } from "@/components/ui/Panel";
import { Pill } from "@/components/ui/Pill";
import { KIND_TAG_CLASS, PAGE_TITLE_CLASS, noticeClass } from "@/components/ui/styles";
import { statusPillTone } from "@/components/ui/task-detail-labels";
import { TaskDetailActions } from "@/components/ui/task-detail-actions";
import { TaskDetailArtifact } from "@/components/ui/task-detail-artifact";
import { TaskDetailChecks } from "@/components/ui/task-detail-checks";
import { TaskDetailCopyAction } from "@/components/ui/task-detail-copy-action";
import { TaskDetailPrompts } from "@/components/ui/task-detail-prompts";
import { TaskDetailSources } from "@/components/ui/task-detail-sources";
import { isAppError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { logger } from "@/lib/logger";
import { copyAllText, copyBlocks } from "@/modules/copy/text";
import { getCopyDoc, getCopyJob } from "@/modules/copy/service";
import { taskStatusWithRun } from "@/modules/pipeline/progress";
import { getTaskPrompts, listRuns } from "@/modules/pipeline/service";
import { readSettingValues } from "@/modules/setting/service";
import { TASK_STATUS_LABELS } from "@/modules/task/schema";
import { getTask, type TaskView } from "@/modules/task/service";
import { TASK_PURPOSE_LABELS } from "@/modules/task/purposes";
import { getValidation } from "@/modules/validation/service";

/**
 * 任务详情（`docs/prd/03-tasks.md`「任务详情」、`docs/design/workbench.md` §7.4）。
 *
 * 页面只取数并把三块面板摆好：左栏成品图与校验评审、右栏素材与参数与配套文案、底部动作条。
 * 动作、轮询、弹窗都在客户端组件里，服务端不保存任何中间态。
 *
 * 状态一律由服务端改（PRD MUST 5）：这里没有「模拟完成」那种界面直接写状态的入口。
 */
export const dynamic = "force-dynamic";

export default async function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let task: TaskView;
  try {
    task = await getTask(id);
  } catch (error) {
    // 只有「任务不存在」翻成 404；数据库不可达这类故障要照常抛出并留日志。
    if (isAppError(error) && error.details?.code === "TASK_NOT_FOUND") notFound();
    logger.error("读取任务失败", { taskId: id, error });
    throw error;
  }

  const [validation, runs, prompts, copyDoc, copyJob, settings] = await Promise.all([
    getValidation(id),
    listRuns(id),
    getTaskPrompts(id),
    getCopyDoc(id),
    getCopyJob(id),
    readSettingValues(),
  ]);

  const blocks = copyDoc ? copyBlocks(copyDoc) : [];
  const latestRun = runs[0] ?? null;
  /** 草稿刚入队、worker 还没认领时，显示状态已由最新执行派生为进行中（MKACG-1104）。 */
  const shownStatus = taskStatusWithRun(task.status, latestRun?.status ?? null);
  /** 商品长图要几张成品图才成立，所以总数在服务端算好传下去。 */
  const artifactCount = runs.filter((run) => run.artifact !== null).length;
  /** 右栏「完成后自动生成文案」开关的当前值：无文案时决定提示语。 */
  const autoCopy = settings.autoCopy !== false;
  const hasCopy = copyDoc !== null && blocks.length > 0;
  /** 文案生成失败时把原因写出来（PRD MUST 6），不再显示「还没有配套文案」。 */
  const copyFailed = copyJob?.status === "failed";
  /** 任务完成后还没有文案时都给手动入口（无论自动生成开关）：失败后按钮叫「重新生成」。 */
  const canGenerateManually = task.status === "done";
  const copyPlaceholder = autoCopy
    ? "还没有配套文案，通过之后按开关自动生成。"
    : "还没有配套文案，任务通过之后才能生成。";
  return (
    <div className="space-y-4">
      <header className="space-y-1.5">
        <p className="text-caption font-semibold tracking-wide text-ink-tertiary" data-testid="page-eyebrow">
          任务详情
        </p>
        <h1 className={PAGE_TITLE_CLASS} data-testid="task-title">
          {task.title}
        </h1>
        <p className="flex flex-wrap items-center gap-2">
          <Pill tone={statusPillTone(shownStatus)} data-testid="task-status">
            {TASK_STATUS_LABELS[shownStatus as keyof typeof TASK_STATUS_LABELS] ??
              task.statusLabel}
          </Pill>
          <span className={KIND_TAG_CLASS}>
            {TASK_PURPOSE_LABELS[task.purpose as keyof typeof TASK_PURPOSE_LABELS] ?? task.purposeLabel}
          </span>
          <span className="text-footnote text-ink-tertiary">{formatDateTime(task.updatedAt)}</span>
        </p>
      </header>

      <div className="grid gap-4 min-[720px]:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] min-[1180px]:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div className="space-y-4">
          <TaskDetailArtifact
            // 换了执行就重挂载：轮询与进度都按新一轮重来，不沿用上一轮已落定的记录。
            key={latestRun?.id ?? "no-run"}
            taskId={task.id}
            purpose={task.purpose}
            ratio={task.ratio}
            initialRun={latestRun}
            artifactCount={artifactCount}
            seam={validation.seam}
          />
          <TaskDetailPrompts purpose={task.purpose} stages={prompts.stages} />
          <TaskDetailChecks validation={validation} />
        </div>

        <div className="space-y-4">
          <TaskDetailSources task={task} />

          <Panel title="配套文案" testId="copy-panel">
            {hasCopy ? (
              <CopyBlocks blocks={blocks} allText={copyAllText(copyDoc!)} />
            ) : copyFailed ? (
              <div className="space-y-2">
                <div className={noticeClass("danger")} data-testid="copy-failed">
                  <p>{copyJob?.message || COPY_PAGE_COPY.failedFallback}</p>
                  <p className="mt-1 text-footnote">{COPY_PAGE_COPY.failedNextStep}</p>
                </div>
                <TaskDetailCopyAction taskId={task.id} label={COPY_PAGE_COPY.regenerate} />
              </div>
            ) : canGenerateManually ? (
              <div className="space-y-2">
                <p className="text-body text-ink-secondary">
                  {autoCopy
                    ? "还没有配套文案，可以点下方按钮生成一次。"
                    : "还没有配套文案，设置里关掉了自动生成，可以现在手动生成一次。"}
                </p>
                <TaskDetailCopyAction taskId={task.id} />
              </div>
            ) : (
              <p className="text-body text-ink-secondary">{copyPlaceholder}</p>
            )}
          </Panel>
        </div>
      </div>

      <TaskDetailActions
        task={task}
        status={shownStatus}
        allPassed={validation.allPassed}
      />
    </div>
  );
}
