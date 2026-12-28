/**
 * 一个任务的执行历史与发起执行。
 *
 * POST 只入队：真正的四段推进在进程内 worker 里（AGENTS.md 硬性规则 7），
 * 接口返回后任务仍在跑，界面靠轮询 GET 读阶段进度。
 */
import { requireUser } from "@/modules/auth/service";
import { listRuns, startRun } from "@/modules/pipeline/service";
import { reworkInputSchema } from "@/modules/validation/schema";
import { reworkTask } from "@/modules/validation/service";
import { okResponse, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  return okResponse({ runs: await listRuns(id) });
});

/**
 * 发起执行。请求体可空；带 `directions[]` 与 `note` 时按「按建议重做」处理
 * （`docs/prd/05-validation.md` AC-05-4：旧记录留着，只多一条人工记录）。
 */
export const POST = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  const input = reworkInputSchema.parse(await readJson(request, { optional: true }));

  if (input.directions.length === 0 && input.note === "") {
    return okResponse({ run: await startRun(id) }, 202);
  }

  const result = await reworkTask(id, input);
  return okResponse({ run: result.run, requestReviewId: result.requestReviewId }, 202);
});
