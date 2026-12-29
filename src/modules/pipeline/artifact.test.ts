import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { StageError } from "@/lib/job-failure";
import { writeArtifactFile } from "./artifact";

/**
 * 成品图落盘（MKACG-1083）。
 *
 * 磁盘写入走 `node:fs/promises`，单测把它换成可编排的假实现：既不必在 CI 上真造一个只读目录，
 * 又能精确复现线上那条带服务器绝对路径的 `EACCES`，断言它没有进 `error.message`。
 */
const fsMocks = vi.hoisted(() => ({ mkdir: vi.fn(), writeFile: vi.fn() }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, mkdir: fsMocks.mkdir, writeFile: fsMocks.writeFile };
});

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:55432/test";
process.env.AUTH_SECRET ??= "artifact-test-secret-at-least-32-characters";
process.env.UPLOAD_DIR ??= "./data/uploads";

/** 线上真实出现过的那条异常：`code` 是 `EACCES`，消息里带服务器绝对路径。 */
function permissionDenied(target: string): NodeJS.ErrnoException {
  const error = new Error(`EACCES: permission denied, open '${target}'`) as NodeJS.ErrnoException;
  error.code = "EACCES";
  error.errno = -13;
  error.syscall = "open";
  error.path = target;
  return error;
}

async function pngOf(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 30, g: 120, b: 200 } },
  })
    .png()
    .toBuffer();
}

describe("成品图落盘（AC-1083）", () => {
  it("AC-1083-1 写入 artifacts/<runId>/attempt-<n> 并回填实际像素尺寸", async () => {
    fsMocks.mkdir.mockResolvedValue(undefined);
    fsMocks.writeFile.mockResolvedValue(undefined);
    const bytes = await pngOf(8, 6);

    const file = await writeArtifactFile({
      runId: "run-1",
      attempt: 2,
      image: { bytes, mimeType: "image/png", width: null, height: null },
    });

    expect(file).toMatchObject({
      storageKey: "artifacts/run-1/attempt-2.png",
      mimeType: "image/png",
      bytes: bytes.byteLength,
      width: 8,
      height: 6,
    });
    expect(fsMocks.mkdir).toHaveBeenCalledWith(expect.stringContaining("artifacts/run-1"), {
      recursive: true,
    });
    expect(fsMocks.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("artifacts/run-1/attempt-2.png"),
      bytes,
    );
  });

  it("AC-1083-2 写文件失败包成中文 StageError，不带服务器绝对路径", async () => {
    fsMocks.mkdir.mockResolvedValue(undefined);
    fsMocks.writeFile.mockRejectedValue(permissionDenied("/srv/sparkflow/data/uploads/artifacts/run-1/attempt-1.png"));

    let caught: unknown;
    try {
      await writeArtifactFile({
        runId: "run-1",
        attempt: 1,
        image: { bytes: await pngOf(4, 4), mimeType: "image/png", width: null, height: null },
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StageError);
    const failure = caught as StageError;
    expect(failure.code).toBe("ARTIFACT_WRITE_FAILED");
    expect(failure.message).toBe("成品图写不进磁盘目录，请检查上传目录权限与可用空间");
    expect(failure.message).not.toContain("/srv");
    expect(failure.message).not.toContain("EACCES");
    // 原始异常留在 cause 里，服务端日志才查得到 errno。
    expect((failure.cause as NodeJS.ErrnoException).code).toBe("EACCES");
  });

  it("AC-1083-3 建目录失败同样包成中文 StageError", async () => {
    fsMocks.mkdir.mockRejectedValue(permissionDenied("/srv/sparkflow/data/uploads/artifacts/run-2"));
    fsMocks.writeFile.mockResolvedValue(undefined);

    await expect(
      writeArtifactFile({
        runId: "run-2",
        attempt: 1,
        image: { bytes: await pngOf(4, 4), mimeType: "image/png", width: null, height: null },
      }),
    ).rejects.toMatchObject({
      name: "StageError",
      code: "ARTIFACT_WRITE_FAILED",
      message: "成品图写不进磁盘目录，请检查上传目录权限与可用空间",
    });
    expect(fsMocks.writeFile).not.toHaveBeenCalled();
  });
});
