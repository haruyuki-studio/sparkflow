import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { MAX_ASSET_BYTES, MAX_ASSET_NAME_LENGTH } from "./schema";
import {
  assetStorageKey,
  detectImageMimeType,
  formatMegabytes,
  normalizeAssetKindFilter,
  normalizeAssetQuery,
  parseThumbnailWidth,
  sanitizeUploadedFileName,
  assertAssetUploadSize,
  assertAssetUploadType,
} from "./upload";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);

function expectAppError(run: () => unknown, code: string): AppError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`没有抛出 ${code}`);
}

describe("detectImageMimeType", () => {
  it("识别 PNG 魔数", () => {
    expect(detectImageMimeType(PNG_BYTES)).toBe("image/png");
  });

  it("识别 JPEG 魔数", () => {
    expect(detectImageMimeType(JPEG_BYTES)).toBe("image/jpeg");
  });

  it("GIF 与过短的字节都不认", () => {
    expect(detectImageMimeType(GIF_BYTES)).toBeNull();
    expect(detectImageMimeType(new Uint8Array([]))).toBeNull();
    expect(detectImageMimeType(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});

describe("assetStorageKey", () => {
  it("按真实类型给扩展名，落在 assets 子目录", () => {
    expect(assetStorageKey("a1b2", "image/png")).toBe("assets/a1b2.png");
    expect(assetStorageKey("a1b2", "image/jpeg")).toBe("assets/a1b2.jpg");
  });
});

describe("sanitizeUploadedFileName", () => {
  it("去掉路径只留文件名", () => {
    expect(sanitizeUploadedFileName("/tmp/aa/红底 PNG.png")).toBe("红底 PNG.png");
    expect(sanitizeUploadedFileName("C:\\Users\\me\\bg.jpg")).toBe("bg.jpg");
  });

  it("去掉控制字符并截断到素材名上限", () => {
    expect(sanitizeUploadedFileName("a\u0000b\u001fc.png")).toBe("abc.png");
    expect(sanitizeUploadedFileName(`${"x".repeat(200)}.png`)).toHaveLength(MAX_ASSET_NAME_LENGTH);
  });

  it("空名兜底为「未命名图片」", () => {
    expect(sanitizeUploadedFileName("")).toBe("未命名图片");
    expect(sanitizeUploadedFileName("  ")).toBe("未命名图片");
  });
});

describe("assertAssetUploadSize", () => {
  it("恰好等于上限时通过", () => {
    expect(() => assertAssetUploadSize(MAX_ASSET_BYTES)).not.toThrow();
  });

  it("超过上限抛 FILE_TOO_LARGE 并带上限与实际大小", () => {
    const error = expectAppError(() => assertAssetUploadSize(MAX_ASSET_BYTES + 1), "FILE_TOO_LARGE");
    expect(error.status).toBe(413);
    expect(error.message).toContain("20MB");
    expect(error.details).toMatchObject({
      limitBytes: MAX_ASSET_BYTES,
      actualBytes: MAX_ASSET_BYTES + 1,
    });
  });
});

describe("assertAssetUploadType", () => {
  it("已知类型通过", () => {
    expect(() => assertAssetUploadType("image/png")).not.toThrow();
  });

  it("未知类型抛 UNSUPPORTED_TYPE", () => {
    const error = expectAppError(() => assertAssetUploadType(null), "UNSUPPORTED_TYPE");
    expect(error.status).toBe(415);
    expect(error.message).toBe("只支持 JPG 与 PNG 图片");
  });
});

describe("formatMegabytes", () => {
  it("不足 1MB 显示 KB 整数（AC-1）", () => {
    expect(formatMegabytes(18 * 1024)).toBe("18KB");
    expect(formatMegabytes(120 * 1024)).toBe("120KB");
  });

  it("不足 1KB 也给出 KB，不出现 0MB", () => {
    expect(formatMegabytes(0)).not.toContain("0MB");
    expect(formatMegabytes(512)).toBe("1KB");
  });

  it("1MB 及以上维持 MB 写法（AC-1）", () => {
    expect(formatMegabytes(1024 * 1024)).toBe("1MB");
    expect(formatMegabytes(1024 * 1024 - 1)).toBe("1MB");
    expect(formatMegabytes(1.5 * 1024 * 1024)).toBe("1.5MB");
    expect(formatMegabytes(1024 * 1024 * 1.55)).toBe("1.6MB");
    expect(formatMegabytes(MAX_ASSET_BYTES)).toBe("20MB");
  });
});

describe("normalizeAssetKindFilter", () => {
  it("三个类型原样返回", () => {
    expect(normalizeAssetKindFilter("motif")).toBe("motif");
    expect(normalizeAssetKindFilter("scene")).toBe("scene");
    expect(normalizeAssetKindFilter("white")).toBe("white");
  });

  it("空值、all 与未知取值都归到 all", () => {
    expect(normalizeAssetKindFilter(null)).toBe("all");
    expect(normalizeAssetKindFilter(undefined)).toBe("all");
    expect(normalizeAssetKindFilter("")).toBe("all");
    expect(normalizeAssetKindFilter("  ")).toBe("all");
    expect(normalizeAssetKindFilter("all")).toBe("all");
    expect(normalizeAssetKindFilter("Motif")).toBe("all");
    expect(normalizeAssetKindFilter("artifact")).toBe("all");
  });

  it("去掉首尾空白再判定", () => {
    expect(normalizeAssetKindFilter(" scene ")).toBe("scene");
  });
});

describe("normalizeAssetQuery", () => {
  it("空查询等于不筛", () => {
    expect(normalizeAssetQuery(new URLSearchParams())).toEqual({ q: "", kind: null });
  });

  it("关键词去首尾空白，类型归一化", () => {
    expect(normalizeAssetQuery(new URLSearchParams("q=%20%E8%93%9D%20&kind=white"))).toEqual({
      q: "蓝",
      kind: "white",
    });
  });

  it("kind=all 视为不筛类型", () => {
    expect(normalizeAssetQuery(new URLSearchParams("kind=all"))).toEqual({ q: "", kind: null });
  });

  it("关键词截断到素材名上限", () => {
    const q = "x".repeat(MAX_ASSET_NAME_LENGTH + 20);
    expect(normalizeAssetQuery(new URLSearchParams({ q })).q).toHaveLength(MAX_ASSET_NAME_LENGTH);
  });
});

describe("parseThumbnailWidth", () => {
  it("接受 1–2048 的整数", () => {
    expect(parseThumbnailWidth("320")).toBe(320);
    expect(parseThumbnailWidth("2048")).toBe(2048);
  });

  it("其余一律当作没有传", () => {
    expect(parseThumbnailWidth(null)).toBeUndefined();
    expect(parseThumbnailWidth("")).toBeUndefined();
    expect(parseThumbnailWidth("0")).toBeUndefined();
    expect(parseThumbnailWidth("2049")).toBeUndefined();
    expect(parseThumbnailWidth("12.5")).toBeUndefined();
    expect(parseThumbnailWidth("wide")).toBeUndefined();
  });
});
