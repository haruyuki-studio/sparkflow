/**
 * 某个角色的网关：保存（没有就建）与删除。
 *
 * 路径参数是角色而不是 id：一个角色只有一条网关，id 对界面没有意义。
 */
import { requireUser } from "@/modules/auth/service";
import { deleteGateway, saveGateway } from "@/modules/gateway/service";
import { saveGatewaySchema } from "@/modules/gateway/schema";
import { okResponse, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ role: string }>;
}

export const PUT = route(async (request: Request, context: Context) => {
  await requireUser();
  const { role } = await context.params;
  const input = saveGatewaySchema.parse(await readJson(request));
  return okResponse({ slot: await saveGateway(role, input) });
});

export const DELETE = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { role } = await context.params;
  await deleteGateway(role);
  return okResponse({ deleted: role });
});
