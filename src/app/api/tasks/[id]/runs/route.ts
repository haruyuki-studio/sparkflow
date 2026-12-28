/**
 * 一个任务的执行历史与发起执行。
 *
 * POST 只入队：真正的四段推进在进程内 worker 里（AGENTS.md 硬性规则 7），
 * 接口返回后任务仍在跑，界面靠轮询 GET 读阶段进度。
 */
import { requireUser } from "@/modules/auth/service";
import { listRuns, startRun } from "@/modules/pipeline/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  return okResponse({ runs: await listRuns(id) });
});

export const POST = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  return okResponse({ run: await startRun(id) }, 202);
});
