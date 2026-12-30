"use client";

import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { Icon, type IconName } from "@/components/ui/icons";
import { KIND_TAG_CLASS, buttonClass, noticeClass } from "@/components/ui/styles";
import {
  TASK_BATCH_PURPOSES,
  TASK_PURPOSES,
  TASK_PURPOSE_DESCRIPTIONS,
  TASK_PURPOSE_LABELS,
  TASK_PURPOSE_TAGS,
  type TaskAssetRole,
  type TaskPurpose,
} from "@/modules/task/schema";
import { requiredSlots, slotLabel } from "@/modules/task/slots";

import { thumbnailStyle } from "./task-thumbnail";
import type { WizardAsset, WizardRule, WizardSlots } from "./wizard-types";

/**
 * 向导第一步：明确用途 → 配素材（`docs/design/workbench.md` §7.5）。
 *
 * 用途卡与槽位都是 `aria-pressed` 的按钮：选中的用途决定要配哪几格素材，
 * 素材选择器按槽位分开列，避免把图案源图放进场景底图的位置（`docs/prd/03-tasks.md` MUST 2）。
 */
const PURPOSE_ICONS: Record<TaskPurpose, IconName> = {
  compose: "layers",
  white: "eraser",
  seamless: "repeat",
  scene: "scene",
};

export interface WizardPurposeStepProps {
  assets: readonly WizardAsset[];
  rules: readonly WizardRule[];
  purpose: TaskPurpose | null;
  slots: WizardSlots;
  onChoosePurpose: (purpose: TaskPurpose) => void;
  onPick: (role: TaskAssetRole, assetId: string) => void;
}

export function WizardPurposeStep({
  assets,
  rules,
  purpose,
  slots,
  onChoosePurpose,
  onPick,
}: WizardPurposeStepProps) {
  const onRules = rules.filter((rule) => rule.on).map((rule) => rule.label);
  /** 单槽位用途可以勾多张：一次提交建 N 个任务（F-04）；贴图合成每格只放一张。 */
  const multiple = purpose !== null && TASK_BATCH_PURPOSES.includes(purpose);

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-heading font-semibold text-ink">明确用途</h2>
        {/* 用途卡和下面的素材按钮无障碍名都以中文开头，素材名里也可能出现同样的词，
            所以给这组用途卡一个 testid，用例按它限定范围再按名字找。 */}
        <div className="grid gap-2.5 min-[720px]:grid-cols-2" data-testid="purpose-options">
          {TASK_PURPOSES.map((value) => {
            const active = value === purpose;
            const tag = TASK_PURPOSE_TAGS[value];
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => onChoosePurpose(value)}
                className={[
                  "flex w-full items-center gap-3 rounded-md border p-3 text-left transition-colors",
                  active
                    ? "border-accent-strong bg-accent-soft"
                    : "border-line bg-panel hover:border-line-strong hover:bg-soft",
                ].join(" ")}
              >
                <span
                  aria-hidden="true"
                  className={[
                    "flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-md",
                    active ? "bg-accent-strong text-on-inverse" : "bg-soft text-ink-secondary",
                  ].join(" ")}
                >
                  <Icon name={PURPOSE_ICONS[value]} />
                </span>
                <span className="min-w-0 space-y-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-label font-semibold text-ink">
                      {TASK_PURPOSE_LABELS[value]}
                    </span>
                    {tag ? <span className={KIND_TAG_CLASS}>{tag}</span> : null}
                  </span>
                  <span className="block text-caption text-ink-tertiary">
                    {TASK_PURPOSE_DESCRIPTIONS[value]}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {purpose ? (
        <>
          <section className="space-y-3">
            <h2 className="text-heading font-semibold text-ink">上传素材</h2>
            <div className="grid gap-2.5 min-[720px]:grid-cols-2">
              {requiredSlots(purpose).map((role) => {
                const chosen = (slots[role] ?? []).flatMap((id) => {
                  const item = assets.find((asset) => asset.id === id);
                  return item ? [item] : [];
                });
                const asset = chosen[0];
                return (
                  <div
                    key={role}
                    className={[
                      "flex items-center gap-3 rounded-md border p-2.5",
                      asset ? "border-line bg-panel" : "border-dashed border-line-strong bg-panel",
                    ].join(" ")}
                  >
                    <div
                      aria-hidden="true"
                      className="h-[50px] w-[66px] shrink-0 rounded-xs border border-line bg-soft"
                      style={thumbnailStyle(asset?.imageUrl, purpose)}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-label font-semibold text-ink">{slotLabel(role)}</p>
                      <p className="text-caption text-ink-tertiary">
                        {asset
                          ? chosen.length > 1
                            ? `${asset.name} 等 ${chosen.length} 张`
                            : asset.name
                          : multiple
                            ? "未选择 · 在下方素材中勾选，可多张"
                            : "未选择 · 在下方素材中选一张"}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-4">
            {requiredSlots(purpose).map((role) => {
              const options = assets.filter((asset) => asset.kind === role);
              return (
                <div key={role} className="space-y-2">
                  <p className="text-footnote font-medium text-ink-secondary">
                    选择{slotLabel(role)}
                    {multiple ? "（可多张）" : ""}
                  </p>
                  {options.length === 0 ? (
                    <EmptyState
                      message={`还没有${slotLabel(role)}`}
                      hint="到素材库上传后回到这里选择。"
                      action={
                        <Link href="/library" className={buttonClass({ variant: "secondary", size: "sm" })}>
                          去素材库
                        </Link>
                      }
                    />
                  ) : (
                    <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
                      {options.map((asset) => {
                        const selected = (slots[role] ?? []).includes(asset.id);
                        return (
                          <li key={asset.id}>
                            <button
                              type="button"
                              aria-pressed={selected}
                              onClick={() => onPick(role, asset.id)}
                              className={[
                                "w-full space-y-1 rounded-md border p-1.5 text-left transition-colors",
                                selected
                                  ? "border-accent-strong ring-2 ring-accent-strong/35"
                                  : "border-line hover:border-line-strong hover:bg-soft",
                              ].join(" ")}
                            >
                              <span
                                aria-hidden="true"
                                className="block aspect-square w-full rounded-xs border border-line bg-soft"
                                style={thumbnailStyle(asset.imageUrl, null)}
                              />
                              <span className="block truncate text-caption text-ink">{asset.name}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </section>

          {onRules.length > 0 ? (
            <p className={noticeClass("warning")}>已按通用规则：{onRules.join(" · ")}</p>
          ) : null}
        </>
      ) : (
        <p className="text-body text-ink-tertiary">先选一个用途，下面会列出要配的素材槽位。</p>
      )}
    </div>
  );
}
