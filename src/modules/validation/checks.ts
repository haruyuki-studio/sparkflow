/**
 * 五项自检与评审意见的解析、汇总与文案（docs/prd/05-validation.md）。
 *
 * 这里只有纯函数：提示词怎么拼、上游回的那段文字怎么解析成结构化意见、五项怎么数、
 * 「仍然通过」与「按建议重做」写什么。落库与调用网关在 `service.ts`。
 */
import type { TaskPurpose } from "@/modules/task/schema";
import {
  CHECK_ITEMS,
  CHECK_REASON_FALLBACK,
  JUDGE_FAILURE_PREFIX,
  MANUAL_APPROVE_PREFIX,
  REVIEW_DIRECTIONS,
  REVIEW_INSTRUCTION,
  REVIEW_SEVERITIES,
  REVIEW_SEVERITY_LABELS,
  REWORK_PASSED_MESSAGE,
  REWORK_REQUEST_PREFIX,
  SELF_CHECK_INSTRUCTION,
  type CheckItemDefinition,
  type ReviewSeverity,
} from "./constants";

/** 一条自检结论：够写一行 `check_result`。 */
export interface CheckOutcome {
  readonly key: string;
  readonly name: string;
  readonly label: string;
  readonly passed: boolean;
  readonly reason: string | null;
}

/** 一条评审意见：够写一行 `review`。 */
export interface ReviewDraft {
  readonly severity: ReviewSeverity;
  readonly direction: string | null;
  readonly body: string;
}

export interface CheckSummary {
  /** 已判定的通过项数。 */
  readonly passed: number;
  /** 已判定的未通过项数。 */
  readonly failed: number;
  /** 还没有判定结果的项数（界面显示「未判定」，AC-05-8）。 */
  readonly undetermined: number;
  /** 五项全通过：只有这时才允许「通过并完成」（PRD MUST 1）。 */
  readonly allPassed: boolean;
}

/** 按用途取五项清单。 */
export function checkItemsOf(purpose: TaskPurpose): readonly CheckItemDefinition[] {
  return CHECK_ITEMS[purpose];
}

/** 需要视觉判定的项：引用接缝落差的项不在其中，避免重复给结论。 */
export function judgedItemsOf(purpose: TaskPurpose): readonly CheckItemDefinition[] {
  return checkItemsOf(purpose).filter((item) => !item.fromSeam);
}

/** 自检提示词：判什么、每项什么样算通过、回什么形状。 */
export function buildSelfCheckPrompt(items: readonly CheckItemDefinition[]): string {
  const lines = [
    SELF_CHECK_INSTRUCTION,
    "",
    "要判的项：",
    ...items.map((item, index) => `${index + 1}. ${item.name}（key=${item.key}）：${item.label}`),
    "",
    "只回一个 JSON 对象，不要解释：",
    `{"checks":[${items
      .map((item) => `{"key":"${item.key}","passed":true,"reason":""}`)
      .join(",")}]}`,
    "passed 为 true 时 reason 给空字符串；为 false 时必须写具体原因。",
  ];
  return lines.join("\n");
}

/** 评审提示词：视觉评审 Agent 的提示词在前，可解析的要求在后。 */
export function buildReviewPrompt(agentPrompt: string): string {
  return [agentPrompt.trim(), "", REVIEW_INSTRUCTION].join("\n");
}

/**
 * 解析自检结论。只认清单里的 key：上游多给的、少给的都不编造行，
 * 少给的项就是「未判定」（AC-05-8）。
 */
export function parseSelfCheck(text: string, items: readonly CheckItemDefinition[]): CheckOutcome[] {
  const payload = extractJson(text);
  const rows = Array.isArray(payload?.checks) ? payload.checks : [];
  const outcomes: CheckOutcome[] = [];

  for (const item of items) {
    const row = rows.find((entry) => (entry as { key?: unknown } | null)?.key === item.key) as
      | { passed?: unknown; reason?: unknown }
      | undefined;
    if (!row || typeof row.passed !== "boolean") continue;

    const reason = typeof row.reason === "string" ? row.reason.trim() : "";
    outcomes.push({
      key: item.key,
      name: item.name,
      label: item.label,
      passed: row.passed,
      reason: row.passed ? null : reason.length > 0 ? reason : CHECK_REASON_FALLBACK,
    });
  }

  return outcomes;
}

/**
 * 解析评审意见：严重度只留三档、方向只留四选或自定义文字（MUST 5、AC-05-7）。
 * 严重度不是三档之一的行整条丢掉，不猜。
 */
export function parseReviews(text: string): ReviewDraft[] {
  const payload = extractJson(text);
  const rows = Array.isArray(payload?.reviews) ? payload.reviews : [];
  const drafts: ReviewDraft[] = [];

  for (const row of rows) {
    const entry = row as { severity?: unknown; direction?: unknown; body?: unknown } | null;
    const severity = typeof entry?.severity === "string" ? entry.severity.trim() : "";
    const body = typeof entry?.body === "string" ? entry.body.trim() : "";
    if (!isSeverity(severity) || body.length === 0) continue;

    const direction =
      severity === "pass" ? null : normalizeDirection(typeof entry?.direction === "string" ? entry.direction : "");

    drafts.push({ severity, direction, body });
  }

  return drafts;
}

/** 建议方向：四选原词照收，其他非空文字按「自定义文字」收下（PRD MAY）。 */
export function normalizeDirection(value: string): string | null {
  const text = value.trim();
  if (text.length === 0) return null;
  return text;
}

/** 方向是否属于四选之一（界面用来决定是否高亮 chips）。 */
export function isPresetDirection(value: string | null): boolean {
  return value !== null && (REVIEW_DIRECTIONS as readonly string[]).includes(value);
}

export function severityLabelOf(severity: ReviewSeverity): string {
  return REVIEW_SEVERITY_LABELS[severity];
}

function isSeverity(value: string): value is ReviewSeverity {
  return (REVIEW_SEVERITIES as readonly string[]).includes(value);
}

/** 五项怎么数：`total` 是该用途的项数（四项用途都是 5）。 */
export function summarizeChecks(outcomes: readonly CheckOutcome[], total: number): CheckSummary {
  const passed = outcomes.filter((outcome) => outcome.passed).length;
  const failed = outcomes.filter((outcome) => !outcome.passed).length;
  return {
    passed,
    failed,
    undetermined: Math.max(total - outcomes.length, 0),
    allPassed: total > 0 && passed === total,
  };
}

/** 「仍然通过」的留痕正文：开头 + 当时的未通过项快照（PRD MUST 2、AC-05-3）。 */
export function buildManualApproveBody(
  outcomes: readonly CheckOutcome[],
  total: number,
  note = "",
): string {
  const failed = outcomes.filter((outcome) => !outcome.passed);
  const undetermined = Math.max(total - outcomes.length, 0);
  const lines = [MANUAL_APPROVE_PREFIX];

  if (failed.length > 0) {
    lines.push(
      `未通过项：${failed
        .map((outcome) => `${outcome.name}（${outcome.reason ?? CHECK_REASON_FALLBACK}）`)
        .join("；")}`,
    );
  }
  if (undetermined > 0) {
    lines.push(`未判定项：${undetermined} 项`);
  }
  const extra = note.trim();
  if (extra.length > 0) {
    lines.push(`补充说明：${extra}`);
  }

  return lines.join("\n");
}

/** 按建议重做的留痕正文：用户点选的方向 + 其它调整意见。 */
export function buildReworkBody(directions: readonly string[], note = ""): string {
  const lines = [REWORK_REQUEST_PREFIX];

  if (directions.length > 0) {
    lines.push(`调整方向：${directions.join("、")}`);
  }
  const extra = note.trim();
  if (extra.length > 0) {
    lines.push(`其它调整意见：${extra}`);
  }

  return lines.join("\n");
}

/**
 * 重做后的说明文案（PRD「重做」段）：第 2 次及以后且五项全通过时换成
 * 「已按建议重做，自检全部通过」，否则为 null 由界面按普通结论展示。
 */
export function reworkMessageOf(attempt: number, summary: CheckSummary): string | null {
  return attempt > 1 && summary.allPassed ? REWORK_PASSED_MESSAGE : null;
}

/**
 * 判定失败原因的可读文案（MKACG-1103）：从 `run.judge_error` 的 `{ code, message, at }`
 * 里取 message，拼成「自检判定失败：<原因>」；没有可读原因时返回 null。
 */
export function judgeFailureTextOf(error: unknown): string | null {
  const message =
    typeof error === "string"
      ? error
      : error && typeof error === "object" && "message" in error
        ? (error as { message?: unknown }).message
        : null;
  if (typeof message !== "string") return null;
  const trimmed = message.trim();
  return trimmed.length > 0 ? `${JUDGE_FAILURE_PREFIX}：${trimmed}` : null;
}

/** 评审意见展示顺序：高严重度排最前（PRD SHOULD）。 */
export function sortReviewsForDisplay<T extends { severity: string; createdAt: string }>(
  reviews: readonly T[],
): T[] {
  const rank = (severity: string): number => (severity === "high" ? 0 : 1);
  return [...reviews].sort((left, right) => {
    const bySeverity = rank(left.severity) - rank(right.severity);
    if (bySeverity !== 0) return bySeverity;
    return left.createdAt.localeCompare(right.createdAt);
  });
}

/** 从一段可能带说明文字、代码围栏的回复里找出 JSON 对象。 */
export function extractJson(text: string): Record<string, unknown> | null {
  const candidates: string[] = [];

  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence?.[1]) candidates.push(fence[1]);

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate.trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 换下一个候选，解析失败不抛：上游偶尔在 JSON 前后加一句话。
    }
  }

  return null;
}
