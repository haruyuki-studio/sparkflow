/**
 * 接缝落差的判定（docs/prd/05-validation.md「接缝落差」节，PRD MUST 4）。
 *
 * 公式逐字照抄：接缝落差 = 首末两列的平均色差 ÷ 图内相邻列的平均色差，分母下限 4，
 * ≥ 阈值（1.3）判为未通过。三个函数都是纯函数，输入是像素或列均值，不碰文件与数据库，
 * 所以 `seam.test.ts` 能用合成像素直接断言两侧边界与分母下限。
 */
import { SEAM_DIFF_FLOOR, SEAM_RATIO_THRESHOLD } from "./constants";

export interface RgbTriple {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** 解码后的像素：`channels` 是去掉透明通道后的通道数（3 或 4）。 */
export interface PixelGrid {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly data: ArrayLike<number>;
}

export interface SeamVerdict {
  readonly ratio: number;
  readonly threshold: number;
  readonly passed: boolean;
  /** 未通过时的可读原因；通过时为 null。 */
  readonly reason: string | null;
}

/** 每一列的平均色：`(Σ 通道值 / 像素数)` 逐通道取均值。 */
export function columnMeans(grid: PixelGrid): RgbTriple[] {
  const { width, height, channels, data } = grid;
  const columns: RgbTriple[] = [];

  for (let x = 0; x < width; x += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let y = 0; y < height; y += 1) {
      const offset = (y * width + x) * channels;
      r += data[offset] ?? 0;
      g += data[offset + 1] ?? 0;
      b += data[offset + 2] ?? 0;
    }
    columns.push({ r: r / height, g: g / height, b: b / height });
  }

  return columns;
}

/** 两色的欧氏距离：RGB 三通道差的平方和开方，量纲与 0–255 的通道值一致。 */
export function colorDistance(left: RgbTriple, right: RgbTriple): number {
  const dr = left.r - right.r;
  const dg = left.g - right.g;
  const db = left.b - right.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * 比值本身：首末两列色差 ÷ 相邻列平均色差，分母低于 `floor` 时按 `floor` 算。
 *
 * 列少于 2 列时无从比较，返回 0（视为连续）。
 */
export function seamRatioOf(
  columns: readonly RgbTriple[],
  floor: number = SEAM_DIFF_FLOOR,
): number {
  return seamNumbersOf(columns, floor).ratio;
}

/** 一次算法里的中间量：判定、展示与未通过原因都引用同一组数，不各算一遍。 */
interface SeamNumbers {
  readonly ratio: number;
  readonly edgeDistance: number;
  /** 实际用来做分母的值：相邻列平均色差，低于 `floor` 时就是 `floor`。 */
  readonly denominator: number;
}

function seamNumbersOf(columns: readonly RgbTriple[], floor: number): SeamNumbers {
  if (columns.length < 2) {
    return { ratio: 0, edgeDistance: 0, denominator: Math.max(floor, 1) };
  }

  const first = columns[0];
  const last = columns[columns.length - 1];
  const edgeDistance = colorDistance(first, last);

  let adjacentTotal = 0;
  for (let index = 1; index < columns.length; index += 1) {
    adjacentTotal += colorDistance(columns[index - 1], columns[index]);
  }
  const denominator = Math.max(adjacentTotal / (columns.length - 1), floor);

  return { ratio: edgeDistance / denominator, edgeDistance, denominator };
}

/** 判据：比值 ≥ 阈值即未通过（PRD 判定行）。 */
export function judgeSeamRatio(
  ratio: number,
  threshold: number = SEAM_RATIO_THRESHOLD,
): boolean {
  return ratio < threshold;
}

/** 一次完整的接缝判定：比值、阈值、结论与未通过原因。 */
export function measureSeam(
  grid: PixelGrid,
  options: { threshold?: number; floor?: number } = {},
): SeamVerdict {
  const threshold = options.threshold ?? SEAM_RATIO_THRESHOLD;
  const numbers = seamNumbersOf(columnMeans(grid), options.floor ?? SEAM_DIFF_FLOOR);
  // 先舍入再判定：界面上的数字、落库的比值与结论用的是同一个数，
  // 不会出现「接缝落差 1.30 · 通过」这种自相矛盾的一行。
  const ratio = round2(numbers.ratio);
  const passed = judgeSeamRatio(ratio, threshold);

  return {
    ratio,
    threshold,
    passed,
    reason: passed ? null : seamReasonOf(numbers, ratio),
  };

}
/**
 * 界面上那一行：原始输出接缝落差 x.xx · 阈值 1.3 · 通过 / 未通过。
 *
 * 前缀写「原始输出」是因为量的是折边**之前**那张图：落盘的成品图已经折过首末列，
 * 落差恒为 0，界面上的这个数不能让人误以为是成品的接缝（MKACG-1089）。
 */
export function describeSeam(verdict: SeamVerdict): string {
  return `原始输出接缝落差 ${verdict.ratio.toFixed(2)} · 阈值 ${formatThreshold(verdict.threshold)} · ${
    verdict.passed ? "通过" : "未通过"
  }`;
}

/** 阈值按原样显示：1.3 而不是 1.30。 */
export function formatThreshold(threshold: number): string {
  return String(threshold);
}

function seamReasonOf(numbers: SeamNumbers, ratio: number): string {
  // 三个数字取自同一次计算：首末列差 ÷ 分母 = 倍数，句子里对得上。
  return (
    `首末两列的平均色差 ${numbers.edgeDistance.toFixed(1)}，是图内相邻列平均色差 ${numbers.denominator.toFixed(
      1,
    )} 的 ${ratio.toFixed(2)} 倍，超过阈值；右缘图案未跨边界续接，平铺会出现断花。`
  );
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
