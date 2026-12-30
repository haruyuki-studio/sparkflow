import { describe, expect, it } from "vitest";
import {
  contentDispositionOf,
  fitPlanOf,
  isPostEdgeOf,
  postEdgeParamOf,
  postFilenameOf,
  postOpOf,
  upscalePlanOf,
} from "./post";

/**
 * F-02 后处理的两条版式规则（`docs/acceptance/test-cases.md` 的 AC-F02-1 与 AC-F02-2）。
 *
 * 只验算出来的像素：真的解码、补白与合成在 e2e 里按成品图的真像素验，
 * 这里先把「该缩到多少、贴在哪里」算清楚，合成那一步就没有可以自由发挥的余地。
 */

describe("upscalePlanOf", () => {
  it("AC-F02-1 按长边等比放大到目标长边，4:3 的源放大到 8192×6144", () => {
    expect(upscalePlanOf({ width: 1024, height: 768 }, 8192)).toEqual({
      width: 8192,
      height: 6144,
    });
  });

  it("AC-F02-1 竖图按高这一条边放大，宽等比跟上", () => {
    expect(upscalePlanOf({ width: 768, height: 1024 }, 8192)).toEqual({
      width: 6144,
      height: 8192,
    });
  });

  it("AC-F02-1 短边取整，比例不因取整跑偏", () => {
    expect(upscalePlanOf({ width: 1000, height: 667 }, 8192)).toEqual({
      width: 8192,
      height: 5464,
    });
  });

  it("AC-F02-1 源长边已不小于目标时原样返回，不缩小", () => {
    expect(upscalePlanOf({ width: 8192, height: 6144 }, 8192)).toEqual({
      width: 8192,
      height: 6144,
    });
    expect(upscalePlanOf({ width: 12000, height: 9000 }, 8192)).toEqual({
      width: 12000,
      height: 9000,
    });
  });
});

describe("fitPlanOf", () => {
  it("AC-F02-2 4:3 的源装进正方形画布：上下各补一半，左右不留", () => {
    expect(fitPlanOf({ width: 4096, height: 3072 }, { width: 2048, height: 2048 })).toEqual({
      width: 2048,
      height: 1536,
      pasteLeft: 0,
      pasteTop: 256,
    });
  });

  it("AC-F02-2 竖图装进正方形画布：左右各补一半，上下不留", () => {
    expect(fitPlanOf({ width: 3072, height: 4096 }, { width: 2048, height: 2048 })).toEqual({
      width: 1536,
      height: 2048,
      pasteLeft: 256,
      pasteTop: 0,
    });
  });

  it("AC-F02-2 正方形装进正方形画布：比例一致，不留边", () => {
    expect(fitPlanOf({ width: 2048, height: 2048 }, { width: 1024, height: 1024 })).toEqual({
      width: 1024,
      height: 1024,
      pasteLeft: 0,
      pasteTop: 0,
    });
  });

  it("AC-F02-2 源比画布小时等比放大到装得下的最大尺寸", () => {
    expect(fitPlanOf({ width: 512, height: 384 }, { width: 1024, height: 1024 })).toEqual({
      width: 1024,
      height: 768,
      pasteLeft: 0,
      pasteTop: 128,
    });
  });

  it("AC-F02-2 16:9 装进 4:3 画布：上下留边，宽度吃满", () => {
    expect(fitPlanOf({ width: 1920, height: 1080 }, { width: 1024, height: 768 })).toEqual({
      width: 1024,
      height: 576,
      pasteLeft: 0,
      pasteTop: 96,
    });
  });

  it("AC-F02-2 源尺寸不合法时退回整块画布，不产生 NaN", () => {
    expect(fitPlanOf({ width: 0, height: 0 }, { width: 1024, height: 1024 })).toEqual({
      width: 1024,
      height: 1024,
      pasteLeft: 0,
      pasteTop: 0,
    });
  });
});

describe("isPostEdgeOf", () => {
  it("512 到 8192 之间、32 的整数倍才收", () => {
    expect(isPostEdgeOf(512)).toBe(true);
    expect(isPostEdgeOf(8192)).toBe(true);
    expect(isPostEdgeOf(2048)).toBe(true);

    expect(isPostEdgeOf(100)).toBe(false);
    expect(isPostEdgeOf(256)).toBe(false);
    expect(isPostEdgeOf(8448)).toBe(false);
    expect(isPostEdgeOf(1000)).toBe(false);
    expect(isPostEdgeOf(1024.5)).toBe(false);
    expect(isPostEdgeOf(Number.NaN)).toBe(false);
  });
});

describe("postEdgeParamOf", () => {
  it("查询串里的像素边长：纯数字且合法才收", () => {
    expect(postEdgeParamOf("2048")).toBe(2048);
    expect(postEdgeParamOf("8192")).toBe(8192);
  });

  it("缺失、非数字、越界都返回 null，由路由报 400", () => {
    expect(postEdgeParamOf(null)).toBeNull();
    expect(postEdgeParamOf("")).toBeNull();
    expect(postEdgeParamOf("abc")).toBeNull();
    expect(postEdgeParamOf("-2048")).toBeNull();
    expect(postEdgeParamOf("2e3")).toBeNull();
    expect(postEdgeParamOf("100")).toBeNull();
    expect(postEdgeParamOf("8192.0")).toBeNull();
  });
});

describe("postOpOf", () => {
  it("只认 upscale 与 fit，其余一律 null", () => {
    expect(postOpOf("upscale")).toBe("upscale");
    expect(postOpOf("fit")).toBe("fit");
    expect(postOpOf(null)).toBeNull();
    expect(postOpOf("resize")).toBeNull();
  });
});

describe("postFilenameOf", () => {
  it("文件名是「任务标题-操作.png」", () => {
    expect(postFilenameOf("贴图合成 · 图案源图 C16", "upscale")).toBe(
      "贴图合成 · 图案源图 C16-upscale.png",
    );
    expect(postFilenameOf("贴图合成 · 图案源图 C16", "fit")).toBe(
      "贴图合成 · 图案源图 C16-fit.png",
    );
  });

  it("洗掉路径分隔符与控制字符，文件名不会变成另一条路径", () => {
    expect(postFilenameOf("../../etc/passwd", "fit")).toBe("....etcpasswd-fit.png");
    expect(postFilenameOf("贴图\n合成\t·\u0000源图", "upscale")).toBe("贴图合成·源图-upscale.png");
    expect(postFilenameOf("C:\\Windows\\System32", "fit")).toBe("CWindowsSystem32-fit.png");
  });

  it("标题洗净后什么都不剩时用兜底名", () => {
    expect(postFilenameOf("///", "fit")).toBe("成品图-fit.png");
    expect(postFilenameOf("   ", "upscale")).toBe("成品图-upscale.png");
  });
});

describe("contentDispositionOf", () => {
  it("ASCII 兜底名 + RFC 5987 的中文名，响应头保持 ASCII", () => {
    const header = contentDispositionOf("贴图合成-upscale.png");

    expect(header.startsWith('attachment; filename="')).toBe(true);
    expect(header).toContain("filename*=UTF-8''");
    // 响应头只能是 ASCII：中文必须全部百分号编码。
    expect(/^[\x20-\x7e]+$/.test(header)).toBe(true);
    expect(header).toContain(encodeURIComponent("贴图合成"));
    expect(header).toContain('filename="____-upscale.png"');
  });
});
