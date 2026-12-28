/**
 * 鉴权读取成品图。
 *
 * 成品图落在 `UPLOAD_DIR/artifacts/` 下，数据库只存 storage_key（PRD MUST 7）：
 * 不放进 `public/`，也不给可猜测的直链，一律经这里校验登录后读盘。
 * `?w=` 给界面缩略用——只缩小不放大（与素材缩略图同一条取舍）。
 */
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { requireUser } from "@/modules/auth/service";
import { AppError } from "@/lib/errors";
import { route } from "@/lib/http";
import { findArtifactRecord } from "@/modules/pipeline/repo";
import { resolveStoragePath } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** 缩略宽度上限；超过按上限算。 */
const MAX_THUMB_WIDTH = 2048;

interface Context {
  params: Promise<{ id: string }>;
}

function parseWidth(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(parsed, MAX_THUMB_WIDTH);
}

export const GET = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;

  const record = await findArtifactRecord(id);
  if (!record) {
    throw AppError.notFound("成品图不存在", { code: "ARTIFACT_NOT_FOUND", id });
  }

  const bytes = await readFile(resolveStoragePath(record.storageKey));
  const width = parseWidth(new URL(request.url).searchParams.get("w"));

  if (!width) {
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": record.mimeType,
        "cache-control": "private, max-age=3600",
      },
    });
  }

  const thumbnail = await sharp(bytes)
    .resize({ width, withoutEnlargement: true })
    .toBuffer();
  return new Response(new Uint8Array(thumbnail), {
    headers: {
      "content-type": record.mimeType,
      "cache-control": "private, max-age=3600",
    },
  });
});
