import { EmptyState } from "@/components/ui/EmptyState";
import { PAGE_TITLE_CLASS } from "@/components/ui/styles";

/**
 * 素材库占位页（docs/design/workbench.md §7）：图案源图、场景底图与白底底图
 * 三类素材的列表与上传在后续节点实现。本阶段只保证入口可达。
 */
export default function LibraryPage() {
  return (
    <div className="space-y-6">
      <h1 className={PAGE_TITLE_CLASS}>素材库</h1>
      <EmptyState
        message="素材库还没有内容"
        hint="图案源图、场景底图与白底底图会在这里按来源分组显示。"
      />
    </div>
  );
}
