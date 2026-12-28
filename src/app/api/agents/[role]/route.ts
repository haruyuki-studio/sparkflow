/**
 * 保存某个角色的 Agent 绑定：换网关、改提示词。
 */
import { requireUser } from "@/modules/auth/service";
import { saveAgentBinding } from "@/modules/agent-binding/service";
import { saveAgentBindingSchema } from "@/modules/agent-binding/schema";
import { okResponse, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ role: string }>;
}

export const PATCH = route(async (request: Request, context: Context) => {
  await requireUser();
  const { role } = await context.params;
  const input = saveAgentBindingSchema.parse(await readJson(request));
  return okResponse({ agent: await saveAgentBinding(role, input) });
});
