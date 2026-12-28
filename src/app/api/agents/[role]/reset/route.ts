/**
 * 恢复默认提示词：只重置提示词，网关绑定保持不变（docs/prd/07-settings.md「Agent 绑定」）。
 */
import { requireUser } from "@/modules/auth/service";
import { resetAgentBinding } from "@/modules/agent-binding/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ role: string }>;
}

export const POST = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { role } = await context.params;
  return okResponse({ agent: await resetAgentBinding(role) });
});
