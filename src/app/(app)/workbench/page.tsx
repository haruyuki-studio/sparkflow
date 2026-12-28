import { EmptyState } from "@/components/ui/EmptyState";
import { PAGE_TITLE_CLASS } from "@/components/ui/styles";

/**
 * 工作台占位页（docs/design/workbench.md §7）：本阶段只保证入口可达，
 * 统计、待校验、进行中与最近成品在后续节点接入（/api/workbench）。
 */
export default function WorkbenchPage() {
  return (
    <div className="space-y-6">
      <h1 className={PAGE_TITLE_CLASS}>今天要处理哪张图？</h1>
      <EmptyState
        message="工作台还没有接上数据"
        hint="待校验、进行中与最近成品会在后续阶段汇总到这里。"
      />
    </div>
  );
}
