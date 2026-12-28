/**
 * 给任务生成一份配套文案（docs/prd/06-copy.md「数据与接口」）。
 *
 * 只入队：真正的模型调用在进程内 worker 里（AGENTS.md 硬性规则 7），接口立刻返回 202，
 * 界面轮询 `GET /api/copy-docs` 读结果。已有文案时这一轮生成会覆盖它：同一个任务只留一份。
 */
import { requireUser } from "@/modules/auth/service";
import { enqueueCopyDoc } from "@/modules/copy/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const POST = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  return okResponse({ job: await enqueueCopyDoc(id) }, 202);
});
