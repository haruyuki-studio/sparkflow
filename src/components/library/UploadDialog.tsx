"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { ErrorState } from "@/components/ui/ErrorState";
import {
  FIELD_CLASS,
  HINT_CLASS,
  INPUT_CLASS,
  LABEL_CLASS,
  SELECT_CLASS,
  buttonClass,
} from "@/components/ui/styles";
import { fetchJson } from "@/components/api";
import type { AssetView } from "@/modules/asset/service";
import type { AssetKind } from "@/modules/asset/schema";
import { LIBRARY_COPY } from "./copy";
import {
  UPLOAD_ACCEPT,
  UPLOAD_KIND_OPTIONS,
  defaultAssetName,
  uploadLimitsHint,
  validateUploadDraft,
} from "./upload-rules";

/**
 * 上传弹窗（docs/prd/02-library.md）：只收 JPG / PNG、单个不超过 20MB，
 * 素材名与类型两个字段必填。格式或体积不合格时在提交前就把原因显示出来，
 * 不让用户点了「加入素材库」才知道不行。
 */
export interface UploadDialogProps {
  onClose: () => void;
  onUploaded: (asset: AssetView) => void;
  /** 预设素材类型：从某个槽位进来时直接选中该槽位要的类型。 */
  initialKind?: AssetKind;
}

export function UploadDialog({ onClose, onUploaded, initialKind }: UploadDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<AssetKind>(initialKind ?? UPLOAD_KIND_OPTIONS[0].value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function pickFile(next: File | null) {
    setFile(next);
    // 选了图就把素材名预填成文件名，用户仍可改。
    const nextName = next && name.trim().length === 0 ? defaultAssetName(next.name) : name;
    if (next && nextName !== name) setName(nextName);
    setError(next ? validateUploadDraft({ file: next, name: nextName, kind }) : null);
  }

  async function submit() {
    const reason = validateUploadDraft({ file, name, kind });
    if (reason || !file) {
      setError(reason ?? LIBRARY_COPY.uploadNoFile);
      return;
    }

    const form = new FormData();
    form.append("file", file);
    form.append("name", name.trim());
    form.append("kind", kind);

    setSaving(true);
    setError(null);
    try {
      const data = await fetchJson<{ asset: AssetView }>("/api/assets", {
        method: "POST",
        body: form,
      });
      onUploaded(data.asset);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : LIBRARY_COPY.uploadSubmitFailed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog title={LIBRARY_COPY.uploadTitle} width="md" onClose={onClose}>
      <div className={FIELD_CLASS}>
        <label className={LABEL_CLASS} htmlFor="asset-upload-file">
          {LIBRARY_COPY.uploadFileLabel}
        </label>
        <input
          id="asset-upload-file"
          type="file"
          accept={UPLOAD_ACCEPT}
          className={INPUT_CLASS}
          onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
        />
        <span className={HINT_CLASS}>{file ? file.name : uploadLimitsHint()}</span>
      </div>

      <div className={FIELD_CLASS}>
        <label className={LABEL_CLASS} htmlFor="asset-upload-name">
          {LIBRARY_COPY.uploadNameLabel}
        </label>
        <input
          id="asset-upload-name"
          type="text"
          className={INPUT_CLASS}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div className={FIELD_CLASS}>
        <label className={LABEL_CLASS} htmlFor="asset-upload-kind">
          {LIBRARY_COPY.uploadKindLabel}
        </label>
        <select
          id="asset-upload-kind"
          className={SELECT_CLASS}
          value={kind}
          onChange={(event) => setKind(event.target.value as AssetKind)}
        >
          {UPLOAD_KIND_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {error ? <ErrorState message={error} /> : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className={buttonClass({ variant: "ghost" })} onClick={onClose}>
          {LIBRARY_COPY.uploadCancel}
        </button>
        <button
          type="button"
          data-dialog-primary
          className={buttonClass({ variant: "primary" })}
          disabled={saving}
          onClick={submit}
        >
          {LIBRARY_COPY.uploadSubmit}
        </button>
      </div>
    </Dialog>
  );
}
