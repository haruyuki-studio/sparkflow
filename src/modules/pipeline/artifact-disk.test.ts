/**
 * 成品图落盘走真磁盘的用例：AC-F03-5 要求「落库的 `bytes` 与写入磁盘的文件大小一致」，
 * 所以这一份不 mock `node:fs/promises`，真写、真读、真量大小。
 */
import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readImageDimensions } from "@/modules/gateway/compress";
import { writeArtifactFile } from "./artifact";

/** 临时目录放在用户家目录下（AGENTS.md：缓存与临时目录不用 /tmp），跑完即删。 */
const TMP_ROOT = path.join(homedir(), ".cache", "mkacg-artifact-test");

let uploadDir = "";

beforeAll(async () => {
  await mkdir(TMP_ROOT, { recursive: true });
  uploadDir = await mkdtemp(path.join(TMP_ROOT, "upload-"));
  process.env.UPLOAD_DIR = uploadDir;
  process.env.AUTH_SECRET = "x".repeat(48);
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/mkacg_unit";
});

afterAll(async () => {
  await rm(uploadDir, { recursive: true, force: true });
});

/** 一张纯色 PNG，尺寸与真图一致，充当上游返回的成品图。 */
function sourcePng(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 30, g: 60, b: 90 } } })
    .png()
    .toBuffer();
}

describe("成品图落盘（F-03）", () => {
  it("AC-F03-5 按成品目标像素落盘，落库的 bytes 与磁盘文件大小一致", async () => {
    const bytes = await sourcePng(640, 480);

    const file = await writeArtifactFile({
      runId: "run-f03",
      attempt: 1,
      image: { bytes, mimeType: "image/png", width: 640, height: 480 },
      target: { width: 2048, height: 1536 },
    });

    const filepath = path.join(uploadDir, file.storageKey);
    const onDisk = await readFile(filepath);

    expect((await stat(filepath)).size).toBe(file.bytes);
    expect(onDisk.byteLength).toBe(file.bytes);
    expect(file.mimeType).toBe("image/png");
    expect([file.width, file.height]).toEqual([2048, 1536]);
    expect(await readImageDimensions(onDisk)).toEqual({ width: 2048, height: 1536 });
  });

  it("AC-F03-5 没有目标像素时按上游像素原样落盘，宽高取图片实际像素", async () => {
    const bytes = await sourcePng(300, 200);

    const file = await writeArtifactFile({
      runId: "run-f03",
      attempt: 2,
      image: { bytes, mimeType: "image/png", width: null, height: null },
    });

    expect(file.bytes).toBe(bytes.byteLength);
    expect([file.width, file.height]).toEqual([300, 200]);
    expect((await stat(path.join(uploadDir, file.storageKey))).size).toBe(file.bytes);
  });
});
