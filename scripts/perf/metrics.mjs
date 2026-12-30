/**
 * 性能基准的纯计算：p95、阈值判定、中位数与下降判定，以及结果表与机器可读块的渲染。
 *
 * 不碰网络、文件与进程，只用标准 JavaScript；`scripts/perf/run.mjs` 与单测共用这里的定义。
 * 指标清单的来源与口径见 `docs/perf.md`。
 */

/** 指标定义：编号、指标、单位、阈值、判定方向（`le` 越小越好、`ge` 越大越好）。 */
export const METRIC_DEFS = [
  { id: "A1", name: "GET /api/health p95", unit: "ms", threshold: 100, op: "le" },
  { id: "A2", name: "GET /api/workbench p95", unit: "ms", threshold: 200, op: "le" },
  { id: "A3", name: "GET /api/tasks p95", unit: "ms", threshold: 200, op: "le" },
  { id: "A4", name: "GET /api/assets p95", unit: "ms", threshold: 200, op: "le" },
  { id: "A5", name: "GET /api/tasks/:id p95", unit: "ms", threshold: 200, op: "le" },
  { id: "A6", name: "GET /api/tasks/:id/validation p95", unit: "ms", threshold: 200, op: "le" },
  { id: "A7", name: "GET /api/tasks/:id/runs p95", unit: "ms", threshold: 200, op: "le" },
  { id: "B1", name: "页面 /login 加载 p95", unit: "ms", threshold: 1500, op: "le" },
  { id: "B2", name: "页面 /workbench 加载 p95", unit: "ms", threshold: 1500, op: "le" },
  { id: "B3", name: "页面 /tasks 加载 p95", unit: "ms", threshold: 1500, op: "le" },
  { id: "B4", name: "页面 /library 加载 p95", unit: "ms", threshold: 1500, op: "le" },
  { id: "B5", name: "页面 /copy 加载 p95", unit: "ms", threshold: 1500, op: "le" },
  { id: "B6", name: "页面 /settings 加载 p95", unit: "ms", threshold: 1500, op: "le" },
  { id: "B7", name: "页面 /tasks/:id 加载 p95", unit: "ms", threshold: 1500, op: "le" },
  { id: "D1", name: "应用进程常驻内存 RSS", unit: "MiB", threshold: 1536, op: "le" },
];

/** 近几次历史参与下降判定：规则里的「近 7 次」。 */
export const HISTORY_WINDOW = 7;

/** 下降的比例：中位数 × 1.5（低优）或 ÷ 1.5（高优）。 */
export const DECLINE_RATIO = 1.5;

/** 四舍五入到指定小数位；非有限数原样返回。 */
export function round(value, digits) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * p95：样本升序排序后取第 ceil(0.95 × n) 个（1 起算）。
 * 空样本返回 null；非有限数先剔掉，避免一个 NaN 把整段排序弄乱。
 */
export function p95(samples) {
  const values = samples.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (values.length === 0) return null;
  const index = Math.ceil(0.95 * values.length) - 1;
  return values[index];
}

/**
 * 阈值判定：`value` 为 null 或 NaN 记 skipped；`le` 实测不超过阈值过关，
 * `ge` 实测不低于阈值过关。未知方向直接抛错，避免悄悄把指标判过关。
 */
export function verdictOf(value, threshold, op) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "skipped";
  if (op === "le") return value <= threshold ? "pass" : "fail";
  if (op === "ge") return value >= threshold ? "pass" : "fail";
  throw new Error(`未知的判定方向：${op}`);
}

/** 中位数：升序排后取中间那个，偶数个取中间两个的平均；空样本返回 null。 */
export function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * 下降判定（供巡检读取历史后调用）：
 * - 当前结果是 fail 就是下降；
 * - skipped 不参与判定；
 * - 低优指标实测 > 近 7 次中位数 × 1.5 判下降，高优指标实测 < 中位数 ÷ 1.5 判下降；
 * - 历史不足 7 次按已有次数算，没有历史只看阈值。
 *
 * `history` 按时间先后排列，取最后 HISTORY_WINDOW 条，剔除 skipped 留下的空洞。
 */
export function isDecline({ value, result, op, history = [] }) {
  if (result === "skipped" || value === null || value === undefined) return false;
  if (result === "fail") return true;

  const recent = history.filter((item) => Number.isFinite(item)).slice(-HISTORY_WINDOW);
  const mid = median(recent);
  if (mid === null || mid === 0) return false;

  if (op === "le") return value > mid * DECLINE_RATIO;
  if (op === "ge") return value < mid / DECLINE_RATIO;
  throw new Error(`未知的判定方向：${op}`);
}

/** Asia/Shanghai 的当天日期（YYYY-MM-DD），与运行机器的时区无关。 */
export function shanghaiDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type) => parts.find((part) => part.type === type)?.value;
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

function thresholdText(def) {
  return `${def.op === "le" ? "≤" : "≥"} ${def.threshold} ${def.unit}`;
}

/** 一张指标结果：`{ ...def, value, result, reason? }` → Markdown 表格的一行。 */
export function renderTableRow(row) {
  const measured = row.value === null || row.value === undefined ? "—" : `${row.value} ${row.unit}`;
  const result = row.reason ? `${row.result}（${row.reason}）` : row.result;
  return `| ${row.id} | ${row.name} | ${measured} | ${thresholdText(row)} | ${result} |`;
}

/** 完整结果表：表头 + 每个指标一行，编号与指标取自 METRIC_DEFS 的顺序。 */
export function renderTable(rows) {
  const lines = [
    "| 编号 | 指标 | 实测 | 阈值 | 结果 |",
    "| --- | --- | --- | --- | --- |",
    ...rows.map(renderTableRow),
  ];
  return lines.join("\n");
}

/** 机器可读块：`<!-- PERF-JSON ... -->`，正文单行 JSON，供巡检直接 JSON.parse。 */
export function renderPerfJson(payload) {
  return `<!-- PERF-JSON\n${JSON.stringify(payload)}\n-->`;
}

/**
 * 被测应用进程的环境变量：四个关键变量显式传入，覆盖调用方环境里的同名值。
 * `GENERATION_ADAPTER` 固定为 `mock`，不继承外部取值（性能基准不调用真实网关）。
 */
export function appEnvOf({ baseEnv = {}, authSecret, databaseUrl, uploadDir }) {
  return {
    ...baseEnv,
    GENERATION_ADAPTER: "mock",
    AUTH_SECRET: authSecret,
    DATABASE_URL: databaseUrl,
    UPLOAD_DIR: uploadDir,
  };
}

/** 被测地址必须是本机临时端口（`http://127.0.0.1:<port>`），不能指向线上站点。 */
export function isLoopbackBaseUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port !== "";
}

/** 从 `/proc/<pid>/status` 原文里取 VmRSS（MiB）；解析不出来返回 null。 */
export function vmRssMiB(statusText) {
  const matched = /^VmRSS:\s+(\d+)\s+kB$/m.exec(statusText ?? "");
  if (!matched) return null;
  const kib = Number(matched[1]);
  if (!Number.isFinite(kib)) return null;
  return kib / 1024;
}
