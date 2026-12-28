import Link from "next/link";

import { Icon } from "@/components/ui/icons";
import { INPUT_CLASS, chipClass } from "@/components/ui/styles";
import { TASK_STATUS_FILTERS } from "@/modules/task/schema";

/**
 * 任务列表头部（`docs/design/workbench.md` §7.3）：搜索框 + 状态 chip。
 *
 * 搜索走原生 GET 表单：列表本来就是按 URL 渲染的服务端页面，
 * 用表单提交让「搜索后的地址」可复制、可刷新，不引状态管理库（AGENTS.md 规则 8）。
 * chip 是链接而不是按钮（筛选结果是一段可复制、可刷新的地址），选中态用 `aria-current="page"`：
 * `aria-pressed` 只有按钮类角色支持，挂在 `<a>` 上 axe 会判 critical（MKACG-1079）。
 */
function filterHref(status: string, q: string): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  const query = params.toString();
  return query ? `/tasks?${query}` : "/tasks";
}

export interface TaskFiltersProps {
  q: string;
  status: string;
}

export function TaskFilters({ q, status }: TaskFiltersProps) {
  return (
    <div className="flex flex-col gap-3 min-[720px]:flex-row min-[720px]:items-center min-[720px]:justify-between">
      <form action="/tasks" method="get" role="search" className="relative min-[720px]:w-72">
        <Icon
          name="search"
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-tertiary"
        />
        <input
          type="search"
          name="q"
          defaultValue={q}
          aria-label="搜索任务"
          placeholder="搜索任务名、风格"
          className={INPUT_CLASS + " pl-9"}
        />
        {status ? <input type="hidden" name="status" value={status} /> : null}
      </form>

      <ul className="flex flex-wrap gap-2">
        {TASK_STATUS_FILTERS.map((filter) => (
          <li key={filter.value || "all"}>
            <Link
              href={filterHref(filter.value, q)}
              aria-current={filter.value === status ? "page" : undefined}
              className={chipClass(filter.value === status)}
            >
              {filter.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
