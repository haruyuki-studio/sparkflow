/**
 * 读一个任务四段的提示词（`docs/acceptance/test-cases.md` 的 F-05）。
 *
 * 只读：有执行记录时回显执行里落的提示词，没有就按任务当前参数现算，
 * 两种情况都不写库（拼法见 `pipeline/service.ts` 的 `getTaskPrompts`）。
 */
import { requireUser } from "@/modules/auth/service";
import { getTaskPrompts } from "@/modules/pipeline/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  return okResponse(await getTaskPrompts(id));
});
