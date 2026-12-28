/**
 * 测试连接：真实请求一次上游，返回四类结论之一与耗时（docs/prd/07-settings.md MUST 4）。
 */
import { requireUser } from "@/modules/auth/service";
import { testGatewayConnection } from "@/modules/gateway/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ role: string }>;
}

export const POST = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { role } = await context.params;
  return okResponse(await testGatewayConnection(role));
});
