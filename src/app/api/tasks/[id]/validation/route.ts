/**
 * 读一个任务最近一次执行的校验结论（`docs/prd/05-validation.md`、AC-05-1/2/8）。
 *
 * 只读：五项自检、接缝落差与评审意见都由 worker 在执行落盘之后写好了。
 */
import { requireUser } from "@/modules/auth/service";
import { getValidation } from "@/modules/validation/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  return okResponse(await getValidation(id));
});
