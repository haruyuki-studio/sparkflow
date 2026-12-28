/**
 * 仍然通过（`docs/prd/05-validation.md` AC-05-3）。
 *
 * 自检有未通过或未判定项时，人可以直接判定交付：任务变 `done`，同时在这一次执行上留一条
 * 人工结论，写清当时哪些项没过。自检结论本身一个字都不改（PRD MUST NOT 1）。
 */
import { requireUser } from "@/modules/auth/service";
import { approveTask } from "@/modules/validation/service";
import { approveInputSchema } from "@/modules/validation/schema";
import { okResponse, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const POST = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  const input = approveInputSchema.parse(await readJson(request, { optional: true }));
  return okResponse(await approveTask(id, input.note));
});
