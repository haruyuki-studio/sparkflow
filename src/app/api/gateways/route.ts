/**
 * 网关列表：三类角色各一个位置，没配过的那条 `gateway` 为 null。
 *
 * 页面靠这个 null 显示「未配置」，而不是靠 404 猜（docs/prd/07-settings.md「模型网关」）。
 */
import { requireUser } from "@/modules/auth/service";
import { listGatewaySlots } from "@/modules/gateway/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireUser();
  return okResponse({ slots: await listGatewaySlots() });
});
