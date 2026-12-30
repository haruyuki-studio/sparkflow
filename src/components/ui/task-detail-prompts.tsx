"use client";

/**
 * 四段提示词与每段一个「复制」按钮（MKACG-1095）。
 *
 * 显示哪四段、每段叫什么由服务端的阶段计划给（`StagePlanEntry.name` 与 `run_stage.name` 同源），
 * 面板只按 `promptPanelOrderOf` 把这条用途的主段排在最前，不在这里判断用途
 * （AGENTS.md 硬性规则 1）。复制的是面板上逐字显示的那一份原文：看到什么就复制到什么。
 */
import { Panel } from "@/components/ui/Panel";
import { useToast } from "@/components/ui/Toast";
import { buttonClass } from "@/components/ui/styles";
import { copyTextToClipboard } from "@/modules/copy/clipboard";
import { promptPanelOrderOf } from "@/modules/pipeline/plan";
import type { PromptStageView } from "@/modules/pipeline/service";

export interface TaskDetailPromptsProps {
  /** 用途决定哪一段排在最前，取值登记在 `PROMPT_PRIMARY_STAGE_KEYS`。 */
  purpose: string;
  /** 四段提示词，按计划顺序给。 */
  stages: PromptStageView[];
}

export function TaskDetailPrompts({ purpose, stages }: TaskDetailPromptsProps) {
  const toast = useToast();
  const ordered = promptPanelOrderOf(purpose, stages);

  async function copy(stage: PromptStageView) {
    try {
      await copyTextToClipboard(stage.prompt);
      toast.show(`${stage.name}提示词已复制`, { tone: "success" });
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "复制失败", { tone: "danger" });
    }
  }

  return (
    <Panel title="提示词" testId="prompt-panel">
      <ul className="space-y-3">
        {ordered.map((stage) => (
          <li key={stage.key} className="space-y-1.5" data-testid={`prompt-stage-${stage.key}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-panel-title font-semibold text-ink" data-testid="prompt-stage-name">
                {stage.name}
              </h3>
              <button
                type="button"
                className={buttonClass({ variant: "ghost", size: "sm" })}
                data-testid={`prompt-copy-button-${stage.key}`}
                onClick={() => void copy(stage)}
              >
                复制{stage.name}
              </button>
            </div>
            <p
              className="whitespace-pre-wrap break-words font-mono text-body text-ink-secondary"
              data-testid={`prompt-text-${stage.key}`}
            >
              {stage.prompt}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
