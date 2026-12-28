import type { ReactNode } from "react";

/**
 * 状态标签（`docs/design/workbench.md` §6.2）。颜色只取状态色四档（§3.4）与中性色；
 * 失败直接用 `bad`（`--danger` / `--danger-soft`），不另设变量。
 * 组件本身不判断业务状态：业务状态到 tone 的映射由消费方给出，两处都不写颜色字面值（AC-D-1）。
 */
export type PillTone = "neutral" | "draft" | "running" | "review" | "done" | "bad";

export const PILL_TONE_CLASS: Record<PillTone, string> = {
  neutral: "bg-soft text-ink-secondary",
  draft: "bg-status-draft-soft text-status-draft",
  running: "bg-status-running-soft text-status-running",
  review: "bg-status-review-soft text-status-review",
  done: "bg-status-done-soft text-status-done",
  bad: "bg-danger-soft text-danger",
};

export interface PillProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: PillTone;
  children: ReactNode;
}

export function Pill({ tone = "neutral", className, children, ...rest }: PillProps) {
  const classes = [
    "inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-meta font-semibold",
    PILL_TONE_CLASS[tone],
  ];
  if (className) classes.push(className);

  return (
    <span className={classes.join(" ")} {...rest}>
      {children}
    </span>
  );
}
