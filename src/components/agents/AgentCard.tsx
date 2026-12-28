"use client";

/**
 * 一个 Agent 角色的绑定卡（docs/prd/07-settings.md「Agent 绑定」）。
 *
 * 两样东西：网关下拉（只列同用途的）、提示词。保存与恢复默认都只走这一张卡，
 * 恢复默认不动网关绑定。
 */
import { useState } from "react";

import { fetchJson } from "@/components/api";
import { Panel } from "@/components/ui/Panel";
import { Pill } from "@/components/ui/Pill";
import {
  FIELD_CLASS,
  LABEL_CLASS,
  SELECT_CLASS,
  TEXTAREA_CLASS,
  buttonClass,
  noticeClass,
} from "@/components/ui/styles";
import type { AgentBindingView } from "@/modules/agent-binding/view";
import type { GatewayView } from "@/modules/gateway/view";

interface AgentCardProps {
  agent: AgentBindingView;
  gateways: GatewayView[];
  onSaved: (notice: string) => void | Promise<void>;
}

export function AgentCard({ agent, gateways, onSaved }: AgentCardProps) {
  const [gatewayId, setGatewayId] = useState(agent.gatewayId ?? "");
  const [prompt, setPrompt] = useState(agent.prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await fetchJson(`/api/agents/${agent.role}`, {
        method: "PATCH",
        body: JSON.stringify({
          gatewayId: gatewayId.length > 0 ? gatewayId : null,
          prompt,
        }),
      });
      await onSaved(`${agent.label} 已保存`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    setError(null);
    try {
      await fetchJson(`/api/agents/${agent.role}/reset`, { method: "POST" });
      setConfirmingReset(false);
      const data = await fetchJson<{ agents: AgentBindingView[] }>("/api/agents");
      const fresh = data.agents.find((entry) => entry.role === agent.role);
      if (fresh) setPrompt(fresh.prompt);
      await onSaved(`${agent.label} 的提示词已恢复默认`);
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "恢复默认失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      testId={`agent-card-${agent.role}`}
      title={agent.label}
      description={agent.description}
      actions={
        <Pill data-testid={`agent-state-${agent.role}`} tone={agent.ready ? "done" : "draft"}>
          {agent.ready ? "已绑定" : "未绑定"}
        </Pill>
      }
    >
      <div className="space-y-3">
        <label className={FIELD_CLASS}>
          <span className={LABEL_CLASS}>网关（{agent.gatewayRoleLabel}）</span>
          <select
            className={SELECT_CLASS}
            value={gatewayId}
            onChange={(event) => setGatewayId(event.target.value)}
            data-testid={`agent-gateway-${agent.role}`}
          >
            <option value="">未绑定</option>
            {gateways.map((gateway) => (
              <option key={gateway.id} value={gateway.id}>
                {gateway.name}
              </option>
            ))}
          </select>
          {gateways.length === 0 ? (
            <span className="text-caption text-warning">
              还没有「{agent.gatewayRoleLabel}」网关可绑，先去上面的模型网关里配一条。
            </span>
          ) : null}
        </label>

        <label className={FIELD_CLASS}>
          <span className={LABEL_CLASS}>提示词</span>
          <textarea
            className={TEXTAREA_CLASS}
            rows={5}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            data-testid={`agent-prompt-${agent.role}`}
          />
        </label>

        {error ? <p className={noticeClass("danger")}>{error}</p> : null}

        {confirmingReset ? (
          <div className={noticeClass("warning")}>
            <p>恢复默认会重置提示词，网关绑定保持不变。</p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                className={buttonClass({ variant: "primary", size: "sm" })}
                onClick={() => void reset()}
                disabled={busy}
              >
                确认恢复
              </button>
              <button
                type="button"
                className={buttonClass({ variant: "ghost", size: "sm" })}
                onClick={() => setConfirmingReset(false)}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={buttonClass({ variant: "primary", size: "sm" })}
            onClick={save}
            disabled={busy}
          >
            {busy ? "保存中…" : "保存"}
          </button>
          {confirmingReset ? null : (
            <button
              type="button"
              className={buttonClass({ variant: "ghost", size: "sm" })}
              onClick={() => setConfirmingReset(true)}
            >
              恢复默认提示词
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}
