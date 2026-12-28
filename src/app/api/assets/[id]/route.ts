/**
 * 单个素材：读详情、改名改类型、删除（docs/prd/02-library.md 数据接口）。
 */
import { requireUser } from "@/modules/auth/service";
import { updateAssetSchema } from "@/modules/asset/schema";
import { getAsset, removeAsset, updateAsset } from "@/modules/asset/service";
import { okResponse, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  return okResponse({ asset: await getAsset(id) });
});

export const PATCH = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  const input = updateAssetSchema.parse(await readJson(request));
  return okResponse({ asset: await updateAsset(id, input) });
});

export const DELETE = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  await removeAsset(id);
  return okResponse({ removed: id });
});
