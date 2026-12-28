import { EmptyState } from "@/components/ui/EmptyState";
import { PAGE_TITLE_CLASS } from "@/components/ui/styles";

/**
 * 文案占位页（docs/design/workbench.md §7）：商品名、材质名与营销文案
 * 在后续节点实现。本阶段只保证入口可达。
 */
export default function CopyPage() {
  return (
    <div className="space-y-6">
      <h1 className={PAGE_TITLE_CLASS}>文案</h1>
      <EmptyState
        message="还没有文案"
        hint="任务产出的商品名、材质名与营销文案会汇总到这里。"
      />
    </div>
  );
}
