import { EmptyState } from "@/components/ui/EmptyState";
import { noticeClass } from "@/components/ui/styles";
import { TaskCard } from "@/components/tasks/task-card";
import { TaskFilters } from "@/components/tasks/task-filters";
import { firstValues } from "@/lib/search-params";
import { TASK_STATUS_FILTERS, listTasksQuerySchema } from "@/modules/task/schema";
import { listTasks } from "@/modules/task/service";

/**
 * 任务列表（`docs/design/workbench.md` §7.3，`docs/prd/03-tasks.md`）。
 *
 * 筛选条件只从 URL 读：`?q=` 搜任务名与场景风格，`?status=` 是状态 chip。
 * 非法状态值直接当作「全部」，不报错——列表页不该因为手改地址就崩掉。
 * 页面标题由顶栏给出（§5.2），这里只留一个读屏用的 h1，不重复渲染可见标题。
 */
export const dynamic = "force-dynamic";

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = firstValues(await searchParams);
  const status = TASK_STATUS_FILTERS.some((filter) => filter.value === params.status)
    ? params.status
    : "";
  const q = params.q ?? "";
  /** 批量提交（F-04）建完任务后回到这里：`?created=N` 只用来提示一次，不进筛选条件。 */
  const created = Number(params.created ?? "");
  const createdCount = Number.isInteger(created) && created > 0 ? created : 0;

  const parsed = listTasksQuerySchema.safeParse({
    ...(q ? { q } : {}),
    ...(status ? { status } : {}),
  });
  const tasks = await listTasks(parsed.success ? parsed.data : {});
  const filtered = Boolean(q || status);

  return (
    <div className="space-y-4">
      <h1 className="sr-only">任务</h1>

      {createdCount > 0 ? (
        <p className={noticeClass("positive")} data-testid="tasks-created-notice">
          已建 {createdCount} 个任务
        </p>
      ) : null}

      <TaskFilters q={q} status={status} />

      {tasks.length === 0 ? (
        filtered ? (
          <EmptyState message="没有匹配的任务" hint="换个关键词，或把状态切回「全部」。" />
        ) : (
          <EmptyState
            message="还没有任务"
            hint="从顶栏「新建任务」开始，按用途走完五步流程后成品会出现在这里。"
          />
        )
      ) : (
        <>
          <p className="text-footnote text-ink-tertiary" data-testid="task-count">
            {tasks.length} 个任务
          </p>
          <ul className="space-y-2.5" data-testid="task-list">
            {tasks.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
