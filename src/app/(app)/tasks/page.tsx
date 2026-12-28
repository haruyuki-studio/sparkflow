import { EmptyState } from "@/components/ui/EmptyState";
import { PAGE_TITLE_CLASS } from "@/components/ui/styles";

/**
 * 任务列表占位页（docs/design/workbench.md §7）：任务行、五步流程与状态筛选
 * 在后续节点实现。本阶段只保证入口可达。
 */
export default function TasksPage() {
  return (
    <div className="space-y-6">
      <h1 className={PAGE_TITLE_CLASS}>任务</h1>
      <EmptyState
        message="还没有任务"
        hint="从顶栏「新建任务」开始，按用途走完五步流程后成品会出现在这里。"
      />
    </div>
  );
}
