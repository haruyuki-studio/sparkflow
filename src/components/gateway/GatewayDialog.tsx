"use client";

/**
 * 网关配置弹窗（docs/prd/07-settings.md「模型网关」）。
 *
 * 只填四样：名称、Base URL、API Key、模型名。协议由角色决定，不出现在表单里；
 * 编辑时 API Key 留空表示保留原密钥。
 *
 * 地址样例、地址层级说明与模型提示都按角色取自 `GATEWAY_ROLES`（MKACG-1082）：
 * 视觉理解的地址不带 `/v1`，图片生成与文案要带；图片生成与文案的模型必填。
 * 弹窗里不写死任何一条地址规则，新增角色只改模块常量。
 */
import { useState } from "react";

import { fetchJson } from "@/components/api";
import { Dialog } from "@/components/ui/Dialog";
import {
  FIELD_CLASS,
  HINT_CLASS,
  INPUT_CLASS,
  LABEL_CLASS,
  buttonClass,
  noticeClass,
} from "@/components/ui/styles";
import type { GatewaySlotView } from "@/modules/gateway/service";

interface GatewayDialogProps {
  slot: GatewaySlotView;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

export function GatewayDialog({ slot, onClose, onSaved }: GatewayDialogProps) {
  const gateway = slot.gateway;
  const [name, setName] = useState(gateway?.name ?? slot.roleLabel);
  const [baseUrl, setBaseUrl] = useState(gateway?.baseUrl ?? "https://");
  const [apiKey, setApiKey] = useState("");
  const [modelId, setModelId] = useState(gateway?.modelId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const needsModel = slot.needsModel;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await fetchJson(`/api/gateways/${slot.role}`, {
        method: "PUT",
        body: JSON.stringify({
          name,
          baseUrl,
          apiKey: apiKey.trim().length > 0 ? apiKey : undefined,
          modelId: modelId.trim().length > 0 ? modelId : undefined,
        }),
      });
      await onSaved();
    } catch (dialogError) {
      setError(dialogError instanceof Error ? dialogError.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog title={`配置${slot.roleLabel}网关`} width="xl" onClose={onClose}>
      <p className="text-footnote text-ink-tertiary">
        协议固定为 {slot.protocolLabel}，不在这里选择。
      </p>

      <div className="space-y-3">
        <label className={FIELD_CLASS}>
          <span className={LABEL_CLASS}>名称</span>
          <input
            className={INPUT_CLASS}
            value={name}
            onChange={(event) => setName(event.target.value)}
            data-testid="gateway-name"
          />
        </label>

        <label className={FIELD_CLASS}>
          <span className={LABEL_CLASS}>Base URL</span>
          <input
            className={INPUT_CLASS}
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder={slot.baseUrlExample}
            data-testid="gateway-base-url"
          />
          <span className={HINT_CLASS} data-testid="gateway-base-url-hint">
            {slot.baseUrlHint}
          </span>
        </label>

        <label className={FIELD_CLASS}>
          <span className={LABEL_CLASS}>
            {slot.keyLabel}
            {gateway?.hasApiKey ? "（留空保留原值）" : ""}
          </span>
          <input
            className={INPUT_CLASS}
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={gateway?.hasApiKey ? gateway.apiKeyMask : ""}
            data-testid="gateway-api-key"
          />
        </label>

        {needsModel ? (
          <label className={FIELD_CLASS}>
            <span className={LABEL_CLASS}>模型（必填）</span>
            <input
              className={INPUT_CLASS}
              value={modelId}
              onChange={(event) => setModelId(event.target.value)}
              data-testid="gateway-model"
            />
            {slot.modelHint ? (
              <span className={HINT_CLASS} data-testid="gateway-model-hint">
                {slot.modelHint}
              </span>
            ) : null}
          </label>
        ) : null}
      </div>

      {error ? <p className={noticeClass("danger")}>{error}</p> : null}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className={buttonClass({ variant: "ghost", size: "sm" })}
          onClick={onClose}
        >
          取消
        </button>
        <button
          type="button"
          data-dialog-primary
          className={buttonClass({ variant: "primary", size: "sm" })}
          onClick={save}
          disabled={saving}
        >
          {saving ? "保存中…" : "保存"}
        </button>
      </div>
    </Dialog>
  );
}
