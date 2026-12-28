/**
 * Agent 绑定列表：三个角色都在，没绑网关的 `ready` 为 false。
 */
import { requireUser } from "@/modules/auth/service";
import { listAgentBindingViews } from "@/modules/agent-binding/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireUser();
  return okResponse({ agents: await listAgentBindingViews() });
});
