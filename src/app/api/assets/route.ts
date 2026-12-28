/**
 * 素材列表与上传（docs/prd/02-library.md 数据接口）。
 *
 * `GET /api/assets?q=&kind=` 列表：`q` 匹配素材名，`kind` 只认三个类型，两者可叠加。
 * `POST /api/assets` 上传：multipart，字段 `file` / `name` / `kind`。
 */
import { requireUser } from "@/modules/auth/service";
import { assetKindSchema, assetNameSchema } from "@/modules/asset/schema";
import { createAssetFromUpload, listAssets } from "@/modules/asset/service";
import { assertAssetUploadSize, normalizeAssetQuery } from "@/modules/asset/upload";
import { AppError } from "@/lib/errors";
import { okResponse, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = route(async (request: Request) => {
  await requireUser();
  const filter = normalizeAssetQuery(new URL(request.url).searchParams);
  return okResponse({ assets: await listAssets(filter) });
});

async function readUploadForm(request: Request): Promise<FormData> {
  try {
    return await request.formData();
  } catch {
    throw AppError.validationFailed("请求体必须是 multipart/form-data 表单");
  }
}

export const POST = route(async (request: Request) => {
  await requireUser();
  const form = await readUploadForm(request);

  const file = form.get("file");
  if (!(file instanceof File)) throw AppError.validationFailed("请选择要上传的图片");

  const name = assetNameSchema.parse(form.get("name"));
  const kind = assetKindSchema.parse(form.get("kind"));

  // 先按 File.size 挡掉超大文件，免得为了报错把几十 MB 读进内存。
  assertAssetUploadSize(file.size);
  const asset = await createAssetFromUpload({
    name,
    kind,
    originalFileName: file.name,
    bytes: new Uint8Array(await file.arrayBuffer()),
  });

  return okResponse({ asset }, 201);
});
