/**
 * 成品图落盘（docs/architecture.md「文件」）：文件写 `UPLOAD_DIR/artifacts/<runId>/`，
 * 数据库只存 `storage_key`，读取走 `/api/files/artifacts/[id]`。
 *
 * 文件名带 `attempt`：重做时新执行写自己的文件，旧执行的成品图原地不动（PRD MUST 4）。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { StageError } from "@/lib/job-failure";
import { logger } from "@/lib/logger";
import { assertStorageSegment, resolveStoragePath } from "@/lib/storage";
import { readImageDimensions } from "@/modules/gateway/compress";
import { PIPELINE_ERROR_CODES } from "./constants";
import type { StageImage } from "./handlers";
import { resizePlanOf, type ImageSize } from "./resize";

/** 成品图在 `UPLOAD_DIR` 下的子目录。 */
export const ARTIFACT_DIR = "artifacts";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export interface ArtifactFile {
  storageKey: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
}

/** 落盘失败给用户看的原因：写清下一步动作，不带服务器路径与服务端错误码。 */
const WRITE_FAILED_MESSAGE = "成品图写不进磁盘目录，请检查上传目录权限与可用空间";

/**
 * 把一版成品图写到磁盘，返回可以直接写进 `artifact` 的字段。
 *
 * 给了成品目标像素就先缩放到那组像素再写，并统一输出 PNG；没给就按上游返回的像素原样落盘。
 * 尺寸以图片实际像素为准：上游偶尔不回宽高，落库的宽高不能因此留空。
 */
export async function writeArtifactFile(input: {
  runId: string;
  attempt: number;
  image: StageImage;
  /** 成品目标像素；缺省表示按上游返回的像素原样落盘。 */
  target?: ImageSize | null;
}): Promise<ArtifactFile> {
  assertStorageSegment(input.runId, "执行 id 不合法");

  const dimensions = await readImageDimensions(input.image.bytes);
  const plan = input.target ? resizePlanOf(dimensions, input.target) : null;
  const bytes = plan ? await resizePngOf(input.image.bytes, plan) : input.image.bytes;
  const mimeType = plan ? "image/png" : input.image.mimeType;

  const storageKey = `${ARTIFACT_DIR}/${input.runId}/attempt-${input.attempt}.${
    EXTENSIONS[mimeType] ?? "png"
  }`;
  const filepath = resolveStoragePath(storageKey);

  try {
    await mkdir(path.dirname(filepath), { recursive: true });
    await writeFile(filepath, bytes);
  } catch (error) {
    // fs 异常原样抛会把服务器绝对路径带进 run_stage.error 并露到界面上（MKACG-1083）：
    // 给用户看中文原因，原始 errno 与路径只进服务端日志。
    logger.warn("成品图落盘失败", { runId: input.runId, attempt: input.attempt, error });
    throw new StageError(PIPELINE_ERROR_CODES.artifactWriteFailed, WRITE_FAILED_MESSAGE, {
      cause: error,
    });
  }

  return {
    storageKey,
    mimeType,
    bytes: bytes.byteLength,
    width: plan?.width ?? dimensions.width,
    height: plan?.height ?? dimensions.height,
  };
}

/**
 * 缩放到目标像素并统一输出 PNG。
 *
 * 放大用 lanczos3：只补像素、不增加细节，也不做锐化（F-03 边界：不做模型级放大）。
 * `fit: "fill"` 是安全的：缩放比例已经由 `resizePlanOf` 按等比算好，这里只落那组像素。
 */
async function resizePngOf(bytes: Buffer, plan: ImageSize): Promise<Buffer> {
  return sharp(bytes)
    .resize({ width: plan.width, height: plan.height, fit: "fill", kernel: "lanczos3" })
    .png()
    .toBuffer();
}
