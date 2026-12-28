import { WorkbenchHeader } from "@/components/ui/workbench-header";
import { WorkbenchQuickCards } from "@/components/ui/workbench-quick-cards";
import { WorkbenchRecentArtifacts } from "@/components/ui/workbench-recent-artifacts";
import { WorkbenchTaskPanels } from "@/components/ui/workbench-task-panels";
import { noticeClass } from "@/components/ui/styles";
import { WORKBENCH_COPY } from "@/modules/workbench/constants";
import { getWorkbenchOverview } from "@/modules/workbench/service";

/**
 * 工作台（`docs/prd/01-workbench.md`、`docs/design/workbench.md` §7.1）。
 *
 * 五段从上往下：页头与四项统计、用途快捷卡、待校验 / 进行中双栏、最近成品、大促提醒条。
 * 底部提醒条按规范是 warning 语义的固定提示（`docs/prd/01-workbench.md`「大促提醒提示条」、
 * `docs/design/workbench.md` §7.1 `.note-strip`），不是「成功 / 通过」，别改成 positive。
 * 整页只有一次取数（`getWorkbenchOverview`），统计与下面三块列表来自同一份任务列表，
 * 所以「徽标写 2」与「列里能点开 2 条」不会分叉（MUST 1）。
 *
 * 这一页不接侧栏徽标：徽标由布局层决定，没有真实计数就先不传，不为它新增接口。
 */
export const dynamic = "force-dynamic";

export default async function WorkbenchPage() {
  const overview = await getWorkbenchOverview();

  return (
    <div className="space-y-5" data-testid="workbench-page">
      <WorkbenchHeader stats={overview.stats} />
      <WorkbenchQuickCards />
      <WorkbenchTaskPanels review={overview.review} running={overview.running} />
      <WorkbenchRecentArtifacts cards={overview.recent} />
      {overview.promoNotice ? (
        <p className={noticeClass("warning")} data-testid="workbench-promo">
          {WORKBENCH_COPY.promoNotice}
        </p>
      ) : null}
    </div>
  );
}
