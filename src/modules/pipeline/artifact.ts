/**
 * 成品图落盘（docs/architecture.md「文件」）：文件写 `UPLOAD_DIR/artifacts/<runId>/`，
 * 数据库只存 `storage_key`，读取走 `/api/files/artifacts/[id]`。
 *
 * 文件名带 `attempt`：重做时新执行写自己的文件，旧执行的成品图原地不动（PRD MUST 4）。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertStorageSegment, resolveStoragePath } from "@/lib/storage";
import { readImageDimensions } from "@/modules/image-generation/compress";
import type { StageImage } from "./handlers";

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

/**
 * 把一版成品图写到磁盘，返回可以直接写进 `artifact` 的字段。
 * 尺寸以图片实际像素为准：上游偶尔不回宽高，落库的宽高不能因此留空。
 */
export async function writeArtifactFile(input: {
  runId: string;
  attempt: number;
  image: StageImage;
}): Promise<ArtifactFile> {
  assertStorageSegment(input.runId, "执行 id 不合法");

  const extension = EXTENSIONS[input.image.mimeType] ?? "png";
  const storageKey = `${ARTIFACT_DIR}/${input.runId}/attempt-${input.attempt}.${extension}`;
  const target = resolveStoragePath(storageKey);

  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, input.image.bytes);

  const dimensions = await readImageDimensions(input.image.bytes);
  return {
    storageKey,
    mimeType: input.image.mimeType,
    bytes: input.image.bytes.byteLength,
    width: input.image.width ?? dimensions.width,
    height: input.image.height ?? dimensions.height,
  };
}
