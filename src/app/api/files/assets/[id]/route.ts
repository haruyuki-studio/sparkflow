/**
 * 读素材图片字节（docs/architecture.md 第 5 节：文件不进 public，一律带鉴权走接口）。
 *
 * `?w=<像素>` 返回等比缩到该宽度的缩略图，列表用它省流量。
 */
import { requireUser } from "@/modules/auth/service";
import { readAssetFile } from "@/modules/asset/service";
import { parseThumbnailWidth } from "@/modules/asset/upload";
import { route } from "@/lib/http";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export const GET = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  const width = parseThumbnailWidth(new URL(request.url).searchParams.get("w"));
  const file = await readAssetFile(id, width);

  return new Response(new Uint8Array(file.bytes), {
    status: 200,
    headers: {
      "content-type": file.mimeType,
      "content-length": String(file.bytes.byteLength),
      // 素材图片只给当前登录用户看，不走 CDN；同一个 id 的字节不会变，可长缓存。
      "cache-control": "private, max-age=3600",
    },
  });
});

