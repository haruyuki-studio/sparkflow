import { describe, expect, it } from "vitest";
import { MAX_ASSET_BYTES, MAX_ASSET_NAME_LENGTH } from "@/modules/asset/schema";
import { defaultAssetName, uploadLimitsHint, validateUploadDraft } from "./upload-rules";

/** 只用到 name / size / type 三个字段，不必在测试里真的造一份大文件。 */
function fakeFile(name: string, size: number, type: string): File {
  return { name, size, type } as File;
}

const OK_FILE = fakeFile("red.png", 1024, "image/png");

describe("validateUploadDraft", () => {
  it("没有图片时要求先选图", () => {
    expect(validateUploadDraft({ file: null, name: "底图", kind: "motif" })).toBe(
      "请选择要上传的图片",
    );
  });

  it("素材类型不在三类之内时提示选类型", () => {
    expect(validateUploadDraft({ file: OK_FILE, name: "底图", kind: "artifact" })).toBe(
      "请选择素材类型",
    );
  });

  it("超过 20MB 时给出上限与当前体积", () => {
    const reason = validateUploadDraft({
      file: fakeFile("big.png", MAX_ASSET_BYTES + 1, "image/png"),
      name: "底图",
      kind: "scene",
    });
    expect(reason).toContain("20MB");
    expect(reason).toContain("big.png");
  });

  it("恰好 20MB 可以上传", () => {
    expect(
      validateUploadDraft({
        file: fakeFile("edge.png", MAX_ASSET_BYTES, "image/png"),
        name: "底图",
        kind: "scene",
      }),
    ).toBeNull();
  });

  it("GIF 之类的非 JPG/PNG 被挡下", () => {
    expect(
      validateUploadDraft({ file: fakeFile("a.gif", 1024, "image/gif"), name: "底图", kind: "white" }),
    ).toBe("a.gif 不是 JPG 或 PNG 图片");
  });

  it("名称必填且不得超长", () => {
    expect(validateUploadDraft({ file: OK_FILE, name: "   ", kind: "motif" })).toBe("请填写素材名称");
    expect(
      validateUploadDraft({
        file: OK_FILE,
        name: "名".repeat(MAX_ASSET_NAME_LENGTH + 1),
        kind: "motif",
      }),
    ).toBe("素材名称过长");
  });

  it("合规的图返回 null", () => {
    expect(validateUploadDraft({ file: OK_FILE, name: " 红底 ", kind: "motif" })).toBeNull();
    expect(validateUploadDraft({ file: fakeFile("a.jpg", 2048, "image/jpeg"), name: "场景", kind: "scene" })).toBeNull();
  });
});

describe("defaultAssetName", () => {
  it("去掉扩展名", () => {
    expect(defaultAssetName("红底 PNG.png")).toBe("红底 PNG");
    expect(defaultAssetName("bg.jpg")).toBe("bg");
  });

  it("没有扩展名时保留原名", () => {
    expect(defaultAssetName("pattern")).toBe("pattern");
  });

  it("截断到素材名上限", () => {
    expect(defaultAssetName(`${"x".repeat(200)}.png`)).toHaveLength(MAX_ASSET_NAME_LENGTH);
  });
});

describe("uploadLimitsHint", () => {
  it("跟随常量说明格式与体积上限", () => {
    expect(uploadLimitsHint()).toBe("支持 JPG / PNG，单个不超过 20MB");
  });
});
