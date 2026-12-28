/**
 * 设置读取与写入（docs/prd/07-settings.md「数据与接口」）。
 *
 * 只有一份设置，读取方拿到的都是这一份；写入只落被改过的键。
 */
import { requireUser } from "@/modules/auth/service";
import { listSettings, patchSettings } from "@/modules/setting/service";
import { patchSettingsSchema } from "@/modules/setting/schema";
import { okResponse, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireUser();
  return okResponse({ settings: await listSettings() });
});

export const PATCH = route(async (request: Request) => {
  await requireUser();
  const input = patchSettingsSchema.parse(await readJson(request));
  return okResponse({ settings: await patchSettings(input) });
});
