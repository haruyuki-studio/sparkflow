/**
 * 一次文案生成的完整回合：问上游 → 解析成四块 → 按规则修正 → 首轮不合规再问一次。
 *
 * 四块全部合规才交出去（docs/prd/06 MUST 6：失败要说清原因，不留半份文案）。
 * 上游与解析的失败在这里翻成 `AppError`，路由拿到的是可读的中文原因，不是 500。
 */
import { AppError, isAppError } from "@/lib/errors";
import { StageError } from "@/lib/job-failure";
import {
  checkCopyDraft,
  parseCopyDraft,
  type ChatMessage,
  type CopyClient,
  type CopyDraft,
  type CopyDraftIssue,
} from "@/modules/gateway/copy";
import { copyRepairInstruction } from "./prompt";
import { repairBannedMaterial, repairDraft } from "./repair";

export interface GeneratedDraft {
  draft: CopyDraft;
  /** 修正过的字段说明，只进日志。 */
  notes: string[];
}

interface Attempt {
  draft: CopyDraft;
  notes: string[];
  issues: CopyDraftIssue[];
}

function attemptOf(text: string): Attempt {
  const { draft, notes } = repairDraft(parseCopyDraft(text));

  return { draft, notes, issues: checkCopyDraft(draft) };
}

/**
 * 首轮不合规就带着问题清单重生成一次（docs/prd/06 SHOULD「重新生成一次」）；
 * 仍不合规直接失败，把没过的规则原文交给界面。
 */
export async function generateDraft(
  client: CopyClient,
  messages: ChatMessage[],
): Promise<GeneratedDraft> {
  try {
    const firstText = await client.complete(messages);
    const first = attemptOf(firstText);
    if (first.issues.length === 0) return { draft: first.draft, notes: first.notes };

    const secondText = await client.complete([
      ...messages,
      { role: "assistant", content: firstText },
      { role: "user", content: copyRepairInstruction(first.issues) },
    ]);
    const second = settle(attemptOf(secondText));
    if (second.issues.length === 0) {
      return { draft: second.draft, notes: [...first.notes, ...second.notes] };
    }

    throw new AppError("UPSTREAM_FAILED", `文案不合规：${answerOf(second.issues)}`, {
      details: { code: "COPY_DRAFT_INVALID", issues: second.issues },
    });
  } catch (error) {
    throw readableError(error);
  }
}

/**
 * 重生成之后仍不合规时，只剩材质名命中禁用字这一种可按规则兜住：
 * 换成备选再校验一次（docs/prd/06 SHOULD「仍命中则改用不含禁用字的备选并记一条说明」）。
 */
function settle(attempt: Attempt): Attempt {
  if (attempt.issues.length === 0) return attempt;

  const fallback = repairBannedMaterial(attempt.draft);
  if (!fallback) return attempt;

  return {
    draft: fallback.draft,
    notes: [...attempt.notes, ...fallback.notes],
    issues: checkCopyDraft(fallback.draft),
  };
}

function answerOf(issues: readonly CopyDraftIssue[]): string {
  return issues.map((issue) => issue.detail).join("；");
}

/**
 * `StageError` 里的中文原因原样交给界面，只是换成 502 这一档（MUST 6：失败要看得见）。
 *
 * `service.generateCopyDoc` 取网关客户端时也会抛 `StageError`（网关没配置），那里用同一个翻译。
 */
export function readableError(error: unknown): unknown {
  if (isAppError(error) || !(error instanceof StageError)) return error;

  return new AppError("UPSTREAM_FAILED", error.message, {
    details: { code: error.code },
    cause: error,
  });
}
