"use client";

/**
 * 模型网关区块（docs/prd/07-settings.md「模型网关」）。
 *
 * 三类角色各占一格：没配过的那格显示「未配置」并给配置入口，配过的那格显示地址、
 * 密钥掩码、模型名与最近一次测试结论。一个角色只有一条网关，所以这里没有「新增」按钮。
 */
import { useState } from "react";

import { Panel } from "@/components/ui/Panel";
import { Pill } from "@/components/ui/Pill";
import { buttonClass, noticeClass } from "@/components/ui/styles";
import type { GatewaySlotView } from "@/modules/gateway/service";
import type { GatewayView } from "@/modules/gateway/view";
import { fetchJson } from "@/components/api";
import { GatewayDialog } from "./GatewayDialog";

interface GatewaySectionProps {
  initialSlots: GatewaySlotView[];
}

export function GatewaySection({ initialSlots }: GatewaySectionProps) {
  const [slots, setSlots] = useState(initialSlots);
  const [editing, setEditing] = useState<GatewaySlotView | null>(null);
  const [testingRole, setTestingRole] = useState<string | null>(null);
  const [confirmingRole, setConfirmingRole] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "positive" | "warning" | "danger"; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await fetchJson<{ slots: GatewaySlotView[] }>("/api/gateways");
    setSlots(data.slots);
  }

  async function runTest(role: string) {
    setTestingRole(role);
    setNotice(null);
    try {
      const data = await fetchJson<{ result: { outcome: string; ok: boolean; message: string } }>(
        `/api/gateways/${role}/test`,
        { method: "POST" },
      );
      await load();
      setNotice({
        tone: data.result.ok ? "positive" : "danger",
        text: data.result.ok ? "连接正常" : `测试未通过：${data.result.message}`,
      });
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "测试失败" });
    } finally {
      setTestingRole(null);
    }
  }

  async function remove(role: string) {
    setBusy(true);
    setNotice(null);
    try {
      await fetchJson(`/api/gateways/${role}`, { method: "DELETE" });
      await load();
      setConfirmingRole(null);
      setNotice({ tone: "positive", text: "网关已删除" });
    } catch (error) {
      setNotice({ tone: "danger", text: error instanceof Error ? error.message : "删除失败" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-heading font-semibold text-ink">模型网关</h2>
        <p className="text-footnote text-ink-tertiary">
          三类角色各配一条：图片生成走 magpie REST、视觉理解走 magpie MCP、文案走 magpie chat。
        </p>
      </div>

      {notice ? <p className={noticeClass(notice.tone)}>{notice.text}</p> : null}

      <div className="grid gap-3 min-[960px]:grid-cols-3">
        {slots.map((slot) => (
          <Panel
            key={slot.role}
            testId={`gateway-slot-${slot.role}`}
            title={slot.roleLabel}
            description={slot.description}
            actions={
              slot.gateway ? (
                <Pill tone={slot.gateway.lastTest?.ok ? "done" : "bad"}>
                  {lastTestText(slot.gateway)}
                </Pill>
              ) : (
                <Pill tone="draft">未配置</Pill>
              )
            }
          >
            {slot.gateway ? (
              <div className="space-y-3">
                <dl className="space-y-1 text-footnote">
                  <Row label="名称" value={slot.gateway.name} />
                  <Row label="协议" value={slot.gateway.protocolLabel} />
                  <Row label="地址" value={slot.gateway.baseUrl} monospace />
                  <Row label="密钥" value={slot.gateway.apiKeyMask} monospace />
                  <Row label="模型" value={slot.gateway.modelId ?? "使用网关默认"} />
                </dl>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={buttonClass({ variant: "secondary", size: "sm" })}
                    onClick={() => runTest(slot.role)}
                    disabled={testingRole === slot.role}
                  >
                    {testingRole === slot.role ? "测试中…" : "测试连接"}
                  </button>
                  <button
                    type="button"
                    className={buttonClass({ variant: "ghost", size: "sm" })}
                    onClick={() => setEditing(slot)}
                  >
                    编辑
                  </button>
                  {confirmingRole === slot.role ? (
                    <span className="flex items-center gap-2">
                      <button
                        type="button"
                        className={buttonClass({ variant: "danger", size: "sm" })}
                        onClick={() => remove(slot.role)}
                        disabled={busy}
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        className={buttonClass({ variant: "ghost", size: "sm" })}
                        onClick={() => setConfirmingRole(null)}
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={buttonClass({ variant: "ghost", size: "sm" })}
                      onClick={() => setConfirmingRole(slot.role)}
                    >
                      删除
                    </button>
                  )}
                </div>

                {slot.gateway.references.length > 0 ? (
                  <p className="text-caption text-warning">
                    被以下 Agent 使用，删除前先解绑：
                    {slot.gateway.references.map((item) => item.name).join("、")}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-footnote text-ink-secondary">
                  还没有配置。协议固定为 {slot.protocolLabel}。
                </p>
                <button
                  type="button"
                  className={buttonClass({ variant: "primary", size: "sm" })}
                  onClick={() => setEditing(slot)}
                >
                  配置网关
                </button>
              </div>
            )}
          </Panel>
        ))}
      </div>

      {editing ? (
        <GatewayDialog
          slot={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
            setNotice({ tone: "positive", text: "网关已保存" });
          }}
        />
      ) : null}
    </section>
  );
}

function lastTestText(gateway: GatewayView): string {
  const last = gateway.lastTest;
  if (!last) return "未测试";
  if (last.ok) return last.ms === null ? "已连接" : `已连接 · ${last.ms}ms`;
  return last.reason ? `未连接：${last.reason}` : "未连接";
}

function Row({
  label,
  value,
  monospace = false,
}: {
  label: string;
  value: string;
  monospace?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-ink-tertiary">{label}</dt>
      <dd className={monospace ? "break-all font-mono text-ink-secondary" : "text-ink-secondary"}>
        {value}
      </dd>
    </div>
  );
}
