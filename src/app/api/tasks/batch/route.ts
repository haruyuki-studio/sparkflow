/**
 * 批量提交多张素材（F-04，docs/prd/03-tasks.md 接口约定）。
 *
 * `POST /api/tasks/batch`：一次 N 张同类素材，建 N 个参数相同的 `draft` 任务，
 * 返回按素材顺序排好的任务 id。贴图合成有两个槽位，不在批量范围内（400）。
 */
import { okResponse, readJson, route } from "@/lib/http";
import { requireUser } from "@/modules/auth/service";
import { createTaskBatchSchema } from "@/modules/task/schema";
import { createTaskBatch } from "@/modules/task/service";

export const dynamic = "force-dynamic";

export const POST = route(async (request) => {
  await requireUser();
  const input = createTaskBatchSchema.parse(await readJson(request));
  const tasks = await createTaskBatch(input);
  return okResponse({ taskIds: tasks.map((task) => task.id) }, 201);
});
