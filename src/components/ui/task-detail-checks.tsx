/**
 * 任务详情的「校验与评审」面板（docs/prd/05-validation.md）。
 *
 * 五项自检逐个列出结论与原因，评审意见按模块给好的顺序铺开。这里不判断任何东西：
 * 通过与否、结论文案都来自 `getValidation`，`passed` 为 `null` 就写「未判定」（AC-05-8）。
 *
 * 「按建议重做」放在底部动作条，不在这里再放一个：同一个动作两个按钮只会让人猜哪个才作数。
 */
import { Panel } from "@/components/ui/Panel";
import { KIND_TAG_CLASS, noticeClass } from "@/components/ui/styles";
import { checkStateOf } from "@/components/ui/task-detail-labels";
import { CHECK_ITEM_COUNT, REVIEW_SEVERITY_LABELS } from "@/modules/validation/constants";
import type { ValidationView } from "@/modules/validation/service";

const STATE_CLASS: Record<"positive" | "warning" | "neutral", string> = {
  positive: "text-positive",
  warning: "text-warning",
  neutral: "text-ink-tertiary",
};

export interface TaskDetailChecksProps {
  validation: ValidationView;
}

export function TaskDetailChecks({ validation }: TaskDetailChecksProps) {
  const { checks, reviews, summary, message, run, judgeFailure } = validation;

  return (
    <Panel
      title="校验与评审"
      description={
        run
          ? `第 ${run.attempt} 次执行 · 通过 ${summary.passed} / ${CHECK_ITEM_COUNT}${
              summary.undetermined > 0 ? ` · 未判定 ${summary.undetermined}` : ""
            }`
          : undefined
      }
      testId="checks-panel"
    >
      {run ? (
        <div className="space-y-3">
          <ul className="space-y-2" data-testid="check-list">
            {checks.map((check) => {
              const state = checkStateOf(check.passed);
              return (
                <li key={check.key} className="flex items-start justify-between gap-3">
                  <span className="min-w-0 flex-1">
                    <b className="block text-body font-semibold text-ink">{check.name}</b>
                    <span className="block text-footnote text-ink-tertiary">
                      {check.reason ?? check.label}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 text-meta font-semibold ${STATE_CLASS[state.tone]}`}
                    data-testid={`check-state-${check.key}`}
                  >
                    {state.label}
                  </span>
                </li>
              );
            })}
          </ul>

          {judgeFailure ? (
            <p className={noticeClass("warning")} data-testid="judge-failure">
              {judgeFailure}
            </p>
          ) : null}

          {message ? <p className={noticeClass("positive")}>{message}</p> : null}

          <div className="space-y-2">
            <p className="text-footnote font-semibold text-ink-secondary">评审意见</p>
            {reviews.length > 0 ? (
              <ul className="space-y-2" data-testid="review-list">
                {reviews.map((review) => (
                  <li key={review.id} className="space-y-1 rounded-md bg-soft px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={KIND_TAG_CLASS}>
                        {(REVIEW_SEVERITY_LABELS as Record<string, string>)[review.severity] ?? review.severity}
                      </span>
                      {review.direction ? (
                        <span className="text-caption text-ink-tertiary">{review.direction}</span>
                      ) : null}
                    </div>
                    <p className="whitespace-pre-line text-footnote text-ink-secondary">
                      {review.body}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-footnote text-ink-tertiary">还没有评审意见。</p>
            )}
          </div>
        </div>
      ) : (
        <p className="text-footnote text-ink-tertiary">
          这个任务还没有执行结果，执行完成后才有自检结论。
        </p>
      )}
    </Panel>
  );
}
