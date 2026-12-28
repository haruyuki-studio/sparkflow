/**
 * 配套文案清单（docs/prd/06-copy.md「数据与接口」）：已完成任务的四块文案。
 */
import { requireUser } from "@/modules/auth/service";
import { listCopyDocEntries } from "@/modules/copy/service";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireUser();
  return okResponse({ entries: await listCopyDocEntries() });
});
