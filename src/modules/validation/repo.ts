/**
 * 自检与评审的持久化（docs/prd/00-overview.md 第 7 节 `check_result`、`seam_result`、`review`）。
 *
 * 三张表都挂在 `run` 上：一次执行的自检、接缝落差与评审各写各的，互不覆盖（PRD MUST 6）。
 * 写自检用 upsert —— 同一次执行重复判定时更新那五行，而不是越写越多。
 */
import { getDb } from "@/lib/db";
import type { CheckOutcome, ReviewDraft } from "./checks";
import type { ReviewMode } from "./constants";
import type { SeamVerdict } from "./seam";

export interface CheckResultRecord {
  key: string;
  label: string;
  passed: boolean;
  reason: string | null;
}

export interface SeamResultRecord {
  ratio: number;
  threshold: number;
  passed: boolean;
  reason: string | null;
}

export interface ReviewRecord {
  id: string;
  mode: string;
  severity: string;
  direction: string | null;
  body: string;
  createdAt: Date;
}

/** 写五项自检：`(run_id, key)` 唯一，重复判定更新同一行。 */
export async function saveCheckResults(runId: string, outcomes: readonly CheckOutcome[]): Promise<void> {
  if (outcomes.length === 0) return;
  const db = getDb();

  await db.$transaction(
    outcomes.map((outcome) =>
      db.checkResult.upsert({
        where: { runId_key: { runId, key: outcome.key } },
        create: {
          runId,
          key: outcome.key,
          label: outcome.label,
          passed: outcome.passed,
          reason: outcome.reason,
        },
        update: { label: outcome.label, passed: outcome.passed, reason: outcome.reason },
      }),
    ),
  );
}

/** 写接缝落差：一条执行只有一条，`run_id` 唯一。 */
export async function saveSeamResult(runId: string, verdict: SeamVerdict): Promise<void> {
  const db = getDb();
  const values = {
    ratio: verdict.ratio,
    threshold: verdict.threshold,
    passed: verdict.passed,
    reason: verdict.reason,
  };

  await db.seamResult.upsert({
    where: { runId },
    create: { runId, ...values },
    update: values,
  });
}

/** 追加一条评审意见：自动评审、仍然通过与按建议重做都是新增行，不改旧行。 */
export async function insertReview(
  runId: string,
  review: { mode: ReviewMode; severity: ReviewDraft["severity"]; direction: string | null; body: string },
): Promise<void> {
  const db = getDb();
  await db.review.create({ data: { runId, ...review } });
}

export async function listCheckResults(runId: string): Promise<CheckResultRecord[]> {
  const db = getDb();
  return db.checkResult.findMany({
    where: { runId },
    select: { key: true, label: true, passed: true, reason: true },
  });
}

export async function findSeamResult(runId: string): Promise<SeamResultRecord | null> {
  const db = getDb();
  return db.seamResult.findUnique({
    where: { runId },
    select: { ratio: true, threshold: true, passed: true, reason: true },
  });
}

export async function listReviews(runId: string): Promise<ReviewRecord[]> {
  const db = getDb();
  return db.review.findMany({
    where: { runId },
    select: { id: true, mode: true, severity: true, direction: true, body: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
}
