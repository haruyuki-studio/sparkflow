/**
 * 鉴权读取商品长图（`docs/prd/03-tasks.md` MUST 9）。
 *
 * 长图由同一任务的多张成品图实时合成，既不落盘也不存库：来源一变，长图跟着变。
 * `?w=` 给界面缩略用——只缩小不放大（与成品图、素材缩略图同一条取舍）。
 */
import { requireUser } from "@/modules/auth/service";
import { route } from "@/lib/http";
import { LONG_IMAGE_MAX_THUMB_WIDTH } from "@/modules/pipeline/long-image";
import { getLongImage } from "@/modules/pipeline/service";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

/** 缩略宽度上限；超过按上限算。 */
function parseWidth(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(parsed, LONG_IMAGE_MAX_THUMB_WIDTH);
}

export const GET = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  const width = parseWidth(new URL(request.url).searchParams.get("w"));
  const { bytes, mimeType } = await getLongImage(id, width);

  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": mimeType,
      // 长图随成品图变，不能让浏览器把旧的一张按 URL 缓存住。
      "cache-control": "private, max-age=0, must-revalidate",
    },
  });
});
