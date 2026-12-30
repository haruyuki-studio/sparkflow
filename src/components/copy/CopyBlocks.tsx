"use client";

/**
 * 四块文案与复制按钮（docs/prd/06 MUST 3、MUST 6）。
 *
 * 复制的是原文：单块复制只给那一块的文字，「复制全部」按商品名、材质名、营销文案、风险提示
 * 四段排列、段间空一行 —— 顺序与拼法来自文案模块的 `copyAllText`，这里不再拼一遍。
 * 风险提示一块内含三节（主图 / 详情图 / 锁定 SKU 规格图），每节一行带小标题，
 * 行文与 `copyBlockText` 给出的 `text` 逐字一致：看到什么就复制到什么。
 * 复制不成功要说出来（浏览器不支持自动复制时提示手动选中），不能按了没反应。
 */
import { Fragment } from "react";
import { useToast } from "@/components/ui/Toast";
import { buttonClass } from "@/components/ui/styles";
import { copyTextToClipboard } from "@/modules/copy/clipboard";
import type { CopyBlock } from "@/modules/copy/text";

export interface CopyBlocksProps {
  /** 四块文案，顺序就是「复制全部」的排列顺序。 */
  blocks: CopyBlock[];
  /** 「复制全部」的原文。 */
  allText: string;
}

export function CopyBlocks({ blocks, allText }: CopyBlocksProps) {
  const toast = useToast();

  async function copy(key: string, label: string, text: string) {
    try {
      await copyTextToClipboard(text);
      toast.show(`${label}已复制`, { tone: "success" });
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "复制失败", { tone: "danger" });
    }
  }

  return (
    <div className="space-y-3" data-testid="copy-blocks">
      <ul className="space-y-3">
        {blocks.map((block) => (
          <li
            key={block.key}
            className="space-y-1.5 rounded-md border border-line bg-soft p-3"
            data-testid={`copy-block-${block.key}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="text-panel-title font-semibold text-ink">{block.label}</h3>
                <p className="text-caption text-ink-tertiary">{block.rule}</p>
              </div>
              <button
                type="button"
                className={buttonClass({ variant: "ghost", size: "sm" })}
                data-testid={`copy-block-button-${block.key}`}
                onClick={() => void copy(block.key, block.label, block.text)}
              >
                复制{block.label}
              </button>
            </div>
            {block.sections ? (
              <p
                className="whitespace-pre-line break-words text-body text-ink"
                data-testid={`copy-block-text-${block.key}`}
              >
                {block.sections.map((section, index) => (
                  <Fragment key={section.key}>
                    {index === 0 ? null : <br />}
                    <span data-testid={`copy-block-section-${section.key}`}>
                      <span className="font-semibold">{section.label}：</span>
                      {section.text}
                    </span>
                  </Fragment>
                ))}
              </p>
            ) : (
              <p
                className="whitespace-pre-line break-words text-body text-ink"
                data-testid={`copy-block-text-${block.key}`}
              >
                {block.text}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="flex justify-end">
        <button
          type="button"
          className={buttonClass({ variant: "secondary", size: "sm" })}
          data-testid="copy-all-button"
          onClick={() => void copy("all", "全部文案", allText)}
        >
          复制全部
        </button>
      </div>
    </div>
  );
}
