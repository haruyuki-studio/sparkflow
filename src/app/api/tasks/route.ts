/**
 * 任务列表与新建（docs/prd/03-tasks.md 接口约定）。
 *
 * `GET /api/tasks?q=&status=`：搜索词匹配任务名与场景风格，与状态筛选叠加。
 * `POST /api/tasks`：落一条 `draft` 任务，返回它的槽位与参数。
 */
import { okResponse, readJson, route } from "@/lib/http";
import { requireUser } from "@/modules/auth/service";
import { createTaskSchema, listTasksQuerySchema } from "@/modules/task/schema";
import { createTask, listTasks } from "@/modules/task/service";

export const dynamic = "force-dynamic";

/** 空参数按「没传」处理：`?status=` 不该被当成一个非法状态。 */
function queryOf(request: Request): Record<string, string> {
  return Object.fromEntries(
    [...new URL(request.url).searchParams].filter(([, value]) => value !== ""),
  );
}

export const GET = route(async (request) => {
  await requireUser();
  const query = listTasksQuerySchema.parse(queryOf(request));
  return okResponse({ tasks: await listTasks(query) });
});

export const POST = route(async (request) => {
  await requireUser();
  const input = createTaskSchema.parse(await readJson(request));
  return okResponse({ task: await createTask(input) }, 201);
});
