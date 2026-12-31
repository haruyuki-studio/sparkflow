"use client";

import { useState } from "react";

import { UploadDialog } from "@/components/library/UploadDialog";
import { Dialog } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonClass, noticeClass } from "@/components/ui/styles";
import type { AssetView } from "@/modules/asset/service";
import type { TaskAssetRole } from "@/modules/task/schema";
import { slotLabel } from "@/modules/task/slots";

import { thumbnailStyle } from "./task-thumbnail";
import type { WizardAsset } from "./wizard-types";

/**
 * 选择素材弹窗（`docs/design/workbench.md` §7.5）：只列当前槽位该类型的素材。
 *
 * 选择先改弹窗里的草稿，按「确定」才写回槽位，按「取消」不影响已选；
 * 弹窗里可以直接上传新素材，上传成功后放进槽位并关闭弹窗：类型被改成别的类型时不放进这个槽位，
 * 由 `onUpload` 返回一句提示，弹窗留在原地把它显示出来。
 */
export interface AssetPickerDialogProps {
  role: TaskAssetRole;
  multiple: boolean;
  assets: readonly WizardAsset[];
  selectedIds: readonly string[];
  onClose: () => void;
  onConfirm: (role: TaskAssetRole, assetIds: string[]) => void;
  /** 上传成功：返回 `null` 表示已写进槽位（弹窗随即关闭），返回字符串则是留在原地显示的提示。 */
  onUpload: (role: TaskAssetRole, asset: AssetView) => string | null;
}

export function AssetPickerDialog({
  role,
  multiple,
  assets,
  selectedIds,
  onClose,
  onConfirm,
  onUpload,
}: AssetPickerDialogProps) {
  const [draft, setDraft] = useState<string[]>(() => [...selectedIds]);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const label = slotLabel(role);
  const options = assets.filter((asset) => asset.kind === role);

  if (uploading) {
    return (
      <UploadDialog
        initialKind={role}
        onClose={() => setUploading(false)}
        onUploaded={(asset) => {
          setUploading(false);
          const blocked = onUpload(role, asset);
          if (blocked) {
            setNotice(blocked);
            return;
          }
          onClose();
        }}
      />
    );
  }

  function toggle(assetId: string) {
    setDraft((current) => {
      if (!multiple) return [assetId];
      return current.includes(assetId)
        ? current.filter((id) => id !== assetId)
        : [...current, assetId];
    });
  }

  return (
    <Dialog title={`选择${label}`} width="lg" onClose={onClose}>
      <div className="space-y-3">
        {multiple ? (
          <p className="text-footnote text-ink-tertiary">可多张：选多张时每张各建一个任务。</p>
        ) : null}
        {notice ? (
          <p className={noticeClass("warning")} role="status">
            {notice}
          </p>
        ) : null}
        {options.length === 0 ? (
          <EmptyState
            message={`还没有${label}`}
            hint="就地上传一张，上传完会直接选进这个槽位。"
            action={
              <button
                type="button"
                data-dialog-primary
                className={buttonClass({ variant: "primary" })}
                onClick={() => {
                  setNotice(null);
                  setUploading(true);
                }}
              >
                上传新素材
              </button>
            }
          />
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
            {options.map((asset) => {
              const selected = draft.includes(asset.id);
              return (
                <li key={asset.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggle(asset.id)}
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

        <div className="flex flex-wrap items-center justify-end gap-2">
          {options.length > 0 ? (
            <button
              type="button"
              className={buttonClass({ variant: "secondary" })}
              onClick={() => {
                setNotice(null);
                setUploading(true);
              }}
            >
              上传新素材
            </button>
          ) : null}
          <button type="button" className={buttonClass({ variant: "ghost" })} onClick={onClose}>
            取消
          </button>
          {options.length > 0 ? (
            <button
              type="button"
              data-dialog-primary={draft.length > 0 ? "" : undefined}
              className={buttonClass({ variant: "primary" })}
              disabled={draft.length === 0}
              onClick={() => onConfirm(role, draft)}
            >
              {multiple && draft.length > 0 ? `确定选这 ${draft.length} 张` : "确定"}
            </button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
