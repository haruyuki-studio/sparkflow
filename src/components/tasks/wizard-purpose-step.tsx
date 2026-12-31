"use client";

import { useEffect, useRef, useState } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { Icon, type IconName } from "@/components/ui/icons";
import { KIND_TAG_CLASS, buttonClass, noticeClass } from "@/components/ui/styles";
import type { AssetView } from "@/modules/asset/service";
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

import { AssetPickerDialog } from "./asset-picker-dialog";
import { thumbnailStyle } from "./task-thumbnail";
import type { WizardAsset, WizardRule, WizardSlots } from "./wizard-types";

/**
 * 向导第一步：明确用途 → 配素材（`docs/design/workbench.md` §7.5）。
 *
 * 每个要配的槽位是一张卡：空槽位显示主按钮「选择{槽位名}」，已选显示缩略图、素材名与「更换」。
 * 点卡片打开选择素材弹窗，只列该槽位类型的素材，弹窗里可以就地上传（`docs/prd/03-tasks.md` MUST 2）。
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
  onSelectAssets: (role: TaskAssetRole, assetIds: string[]) => void;
  onUploadAsset: (role: TaskAssetRole, asset: AssetView) => string | null;
}

export function WizardPurposeStep({
  assets,
  rules,
  purpose,
  slots,
  onChoosePurpose,
  onSelectAssets,
  onUploadAsset,
}: WizardPurposeStepProps) {
  const [picking, setPicking] = useState<TaskAssetRole | null>(null);
  const onRules = rules.filter((rule) => rule.on).map((rule) => rule.label);
  /** 单槽位用途可以选多张：一次提交建 N 个任务（F-04）；贴图合成每格只放一张。 */
  const multiple = purpose !== null && TASK_BATCH_PURPOSES.includes(purpose);
  const pickingRole =
    picking && purpose && requiredSlots(purpose).includes(picking) ? picking : null;
  /** 槽位卡按钮：弹窗关掉后把焦点还到刚操作的那张卡上（键盘流程，§9.3）。 */
  const slotRefs = useRef<Partial<Record<TaskAssetRole, HTMLButtonElement | null>>>({});
  const openedFor = useRef<TaskAssetRole | null>(null);

  // 在弹窗里就地上传时，上传弹窗与选择弹窗的触发按钮都会随弹窗一起卸载，
  // 焦点没处可还就掉回页面顶端；这里在弹窗关闭后把焦点放回对应的槽位卡。
  useEffect(() => {
    if (pickingRole !== null) return;
    const role = openedFor.current;
    if (!role) return;
    openedFor.current = null;
    slotRefs.current[role]?.focus();
  }, [pickingRole]);

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-heading font-semibold text-ink">明确用途</h2>
        {/* 用途卡和槽位卡的无障碍名都以中文开头，素材名里也可能出现同样的词，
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
                const label = slotLabel(role);
                return (
                  <button
                    key={role}
                    type="button"
                    data-testid={`slot-${role}`}
                    aria-label={asset ? `更换${label}` : `选择${label}`}
                    ref={(node) => {
                      slotRefs.current[role] = node;
                    }}
                    onClick={() => {
                      openedFor.current = role;
                      setPicking(role);
                    }}
                    className={[
                      "flex w-full items-center gap-3 rounded-md border p-2.5 text-left transition-colors",
                      asset
                        ? "border-line bg-panel hover:border-line-strong"
                        : "border-dashed border-line-strong bg-panel hover:bg-soft",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden="true"
                      className="block h-[50px] w-[66px] shrink-0 rounded-xs border border-line bg-soft"
                      style={thumbnailStyle(asset?.imageUrl, purpose)}
                    />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block text-label font-semibold text-ink">{label}</span>
                      {asset ? (
                        <span className="block truncate text-caption text-ink-tertiary">
                          {chosen.length > 1 ? `${asset.name} 等 ${chosen.length} 张` : asset.name}
                        </span>
                      ) : null}
                      <span
                        className={buttonClass({
                          variant: asset ? "secondary" : "primary",
                          size: "sm",
                        })}
                      >
                        {asset ? "更换" : `选择${label}`}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {onRules.length > 0 ? (
            <p className={noticeClass("warning")}>已按通用规则：{onRules.join(" · ")}</p>
          ) : null}

          {pickingRole !== null ? (
            <AssetPickerDialog
              role={pickingRole}
              multiple={multiple}
              assets={assets}
              selectedIds={slots[pickingRole] ?? []}
              onClose={() => setPicking(null)}
              onConfirm={(role, assetIds) => {
                onSelectAssets(role, assetIds);
                setPicking(null);
              }}
              onUpload={onUploadAsset}
            />
          ) : null}
        </>
      ) : (
        <EmptyState
          message="先选一个用途，下面会列出要配的素材槽位。"
        />
      )}
    </div>
  );
}
