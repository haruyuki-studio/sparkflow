/**
 * 单份文案：手动编辑四块（docs/prd/06-copy.md「数据与接口」）。
 *
 * 编辑只改文案本身，不动任务，也不动「是不是人工改过」之外的任何状态。
 */
import { requireUser } from "@/modules/auth/service";
import { saveCopyDoc } from "@/modules/copy/service";
import { saveCopyDocSchema } from "@/modules/copy/schema";
import { okResponse, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const PATCH = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  const input = saveCopyDocSchema.parse(await readJson(request));
  return okResponse({ doc: await saveCopyDoc(id, input) });
});
