import { describe, expect, it } from "vitest";
import type { PixelGrid, RgbTriple } from "./seam";
import {
  colorDistance,
  columnMeans,
  describeSeam,
  formatThreshold,
  judgeSeamRatio,
  measureSeam,
  seamRatioOf,
} from "./seam";

/**
 * 接缝落差判定（MKACG-1074 / AC-1，docs/prd/05-validation.md「接缝落差」节）。
 *
 * 公式逐字照抄：首末两列的平均色差 ÷ 图内相邻列的平均色差，分母下限 4，≥ 1.3 判为未通过。
 * 这里用合成像素与合成列均值把两侧边界、分母下限、列数不足都钉住。
 */

/** 一列灰色：只改 r 通道，方便手算距离。 */
function shade(r: number): RgbTriple {
  return { r, g: 0, b: 0 };
}

/** 把若干列铺成一张 `height` 行的单色列图。 */
function gridOf(columns: readonly RgbTriple[], height = 1, channels = 3): PixelGrid {
  const data: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (const column of columns) {
      data.push(column.r, column.g, column.b, ...(channels === 4 ? [255] : []));
    }
  }
  return { width: columns.length, height, channels, data };
}

describe("columnMeans", () => {
  it("每一列按像素取各通道均值", () => {
    // 2×2：左列 (0,0,0)+(10,20,30)，右列 (10,20,30)+(10,20,30)。
    const grid: PixelGrid = {
      width: 2,
      height: 2,
      channels: 3,
      data: [0, 0, 0, 10, 20, 30, 10, 20, 30, 10, 20, 30],
    };

    expect(columnMeans(grid)).toEqual([{ r: 5, g: 10, b: 15 }, { r: 10, g: 20, b: 30 }]);
  });

  it("四通道像素只取前三个通道", () => {
    const grid: PixelGrid = {
      width: 1,
      height: 2,
      channels: 4,
      data: [10, 0, 0, 255, 30, 0, 0, 255],
    };

    expect(columnMeans(grid)).toEqual([shade(20)]);
  });
});

describe("colorDistance", () => {
  it("是三通道差值的欧氏距离", () => {
    expect(colorDistance({ r: 0, g: 0, b: 0 }, { r: 3, g: 4, b: 0 })).toBe(5);
  });
});

describe("seamRatioOf", () => {
  it("AC-1 渐变图的分母小于下限时按 4 算，比值 ≥ 1.3 判未通过", () => {
    // 首末两列差 10，相邻列每步差 2：10 ÷ max(2, 4) = 2.5。
    const columns = [shade(0), shade(2), shade(4), shade(6), shade(8), shade(10)];

    expect(seamRatioOf(columns)).toBeCloseTo(2.5, 10);
    expect(judgeSeamRatio(seamRatioOf(columns))).toBe(false);
  });

  it("AC-1 图内变化剧烈时分母用真实均值，比值 < 1.3 判通过", () => {
    // 首末两列差 6，相邻列每步差 10、10、10、4：6 ÷ 8.5 ≈ 0.706。
    const columns = [shade(0), shade(10), shade(0), shade(10), shade(6)];

    expect(seamRatioOf(columns)).toBeCloseTo(6 / 8.5, 10);
    expect(judgeSeamRatio(seamRatioOf(columns))).toBe(true);
  });

  it("AC-1 分母下限正好是 4：相邻列平均差恰好 4 时不再抬高", () => {
    // 首末两列差 12，相邻列每步差 4：12 ÷ 4 = 3。
    const columns = [shade(0), shade(4), shade(8), shade(12)];

    expect(seamRatioOf(columns)).toBeCloseTo(3, 10);
    expect(seamRatioOf(columns, 1)).toBeCloseTo(3, 10);
  });

  it("AC-1 判定边界：1.29 通过、1.30 未通过", () => {
    expect(judgeSeamRatio(1.29)).toBe(true);
    expect(judgeSeamRatio(1.3)).toBe(false);
    expect(judgeSeamRatio(1.31)).toBe(false);
  });

  it("只有一列时无从比较，比值按 0 算", () => {
    expect(seamRatioOf([shade(200)])).toBe(0);
    expect(seamRatioOf([])).toBe(0);
  });
});

describe("measureSeam", () => {
  it("AC-1 像素图判为未通过时给出比值、阈值与可读原因", () => {
    // 前两列纯黑、最后一列纯白：首末列差 255，相邻列平均差 85，比值 3。
    const verdict = measureSeam(gridOf([shade(0), shade(0), shade(0), shade(255)], 2));

    expect(verdict).toMatchObject({ ratio: 3, threshold: 1.3, passed: false });
    expect(verdict.reason).toContain("超过阈值");
    expect(verdict.reason).toContain("断花");
    expect(describeSeam(verdict)).toBe("原始输出接缝落差 3.00 · 阈值 1.3 · 未通过");
  });

  it("AC-1 首末两列同色时判为通过，没有原因", () => {
    const verdict = measureSeam(gridOf([shade(120), shade(0), shade(120)], 1));

    expect(verdict).toMatchObject({ ratio: 0, passed: true, reason: null });
    expect(describeSeam(verdict)).toBe("原始输出接缝落差 0.00 · 阈值 1.3 · 通过");
  });

  it("比值保留两位小数，阈值按原样显示", () => {
    // 首末列差 5，相邻列每步差 3：5 ÷ 4（下限）= 1.25 → 通过。
    const verdict = measureSeam(gridOf([shade(0), shade(3), shade(6), shade(5)]));

    expect(verdict.ratio).toBe(1.25);
    expect(verdict.passed).toBe(true);
    expect(formatThreshold(verdict.threshold)).toBe("1.3");
  });

  it("AC-1 舍入后的比值就是判定用的比值，边界不会显示「1.30 · 通过」", () => {
    const black: RgbTriple = { r: 0, g: 0, b: 0 };
    const dark: RgbTriple = { r: 3, g: 3, b: 3 };
    // 首末列差 √27 ≈ 5.196，相邻列平均差不足下限 4、按 4 算：1.2990 → 两位小数 1.30。
    const verdict = measureSeam(gridOf([black, black, dark]));

    expect(verdict.ratio).toBe(1.3);
    expect(verdict.passed).toBe(false);
    expect(describeSeam(verdict)).toBe("原始输出接缝落差 1.30 · 阈值 1.3 · 未通过");
    // 原因里的三个数取自同一次计算：5.2 ÷ 4.0 = 1.30。
    expect(verdict.reason).toContain("首末两列的平均色差 5.2");
    expect(verdict.reason).toContain("相邻列平均色差 4.0 的 1.30 倍");
  });

  it("阈值与分母下限可以覆盖，判据本身不变", () => {
    const verdict = measureSeam(gridOf([shade(0), shade(0), shade(10)], 1), {
      threshold: 2,
      floor: 8,
    });

    expect(verdict.ratio).toBe(1.25);
    expect(verdict.threshold).toBe(2);
    expect(verdict.passed).toBe(true);
  });
});
