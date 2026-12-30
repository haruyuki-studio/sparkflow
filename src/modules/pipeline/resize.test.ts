import { describe, expect, it } from "vitest";
import { resizePlanOf } from "./resize";

describe("成品落盘前的画布换算（F-03）", () => {
  it("AC-F03-2 比例一致时直接套用目标像素，等比放大到 8192×6144", () => {
    expect(resizePlanOf({ width: 1024, height: 768 }, { width: 8192, height: 6144 })).toEqual({
      width: 8192,
      height: 6144,
    });
    expect(resizePlanOf({ width: 4096, height: 3072 }, { width: 8192, height: 6144 })).toEqual({
      width: 8192,
      height: 6144,
    });
  });

  it("AC-F03-2 源图比目标大时缩小，缩到目标像素", () => {
    expect(resizePlanOf({ width: 4096, height: 3072 }, { width: 2048, height: 1536 })).toEqual({
      width: 2048,
      height: 1536,
    });
    expect(resizePlanOf({ width: 6000, height: 6000 }, { width: 2048, height: 2048 })).toEqual({
      width: 2048,
      height: 2048,
    });
  });

  it("AC-F03-2 比例不一致时按目标画布等比缩，两个方向都不超出", () => {
    expect(resizePlanOf({ width: 4096, height: 3072 }, { width: 8192, height: 8192 })).toEqual({
      width: 8192,
      height: 6144,
    });
    expect(resizePlanOf({ width: 4096, height: 3072 }, { width: 2048, height: 2048 })).toEqual({
      width: 2048,
      height: 1536,
    });
  });

  it("AC-F03-2 比例不一致且不能整除时宽高各自取整", () => {
    const plan = resizePlanOf({ width: 1000, height: 667 }, { width: 8192, height: 6144 });

    expect(plan).toEqual({ width: 8192, height: 5464 });
    expect(Number.isInteger(plan.width)).toBe(true);
    expect(Number.isInteger(plan.height)).toBe(true);
  });

  it("AC-F03-2 源尺寸不合法时退回目标画布，不让缩放算出 0 或 NaN", () => {
    expect(resizePlanOf({ width: 0, height: 0 }, { width: 2048, height: 1536 })).toEqual({
      width: 2048,
      height: 1536,
    });
    expect(resizePlanOf({ width: -1, height: 600 }, { width: 2048, height: 1536 })).toEqual({
      width: 2048,
      height: 1536,
    });
  });
});
