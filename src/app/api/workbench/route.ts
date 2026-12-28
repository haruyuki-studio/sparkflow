/**
 * 工作台概览（docs/prd/01-workbench.md「数据与接口」）。
 *
 * 一次返回整页需要的数据，页面不再挂载后连发多个请求。
 */
import { okResponse, route } from "@/lib/http";
import { requireUser } from "@/modules/auth/service";
import { getWorkbenchOverview } from "@/modules/workbench/service";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireUser();
  return okResponse(await getWorkbenchOverview());
});
