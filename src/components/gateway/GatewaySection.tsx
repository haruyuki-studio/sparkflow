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
      const data = await fetchJson<{
        result: { outcome: string; ok: boolean; message: string };
        lastTestMs: number;
      }>(`/api/gateways/${role}/test`, { method: "POST" });
      await load();
      // 四类结论都要带耗时（MUST 4）：失败时耗时同样是判断「地址是否可达」的依据。
      setNotice({
        tone: data.result.ok ? "positive" : "danger",
        text: data.result.ok
          ? `连接正常 · ${data.lastTestMs}ms`
          : `测试未通过（${data.lastTestMs}ms）：${data.result.message}`,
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

      {/* 三张卡按 §9.2 的自动栅格排：窄屏一列，宽到放得下第二张就两列，桌面三列。 */}
      <div className="grid gap-3 min-[720px]:grid-cols-[repeat(auto-fit,minmax(240px,1fr))]">
        {slots.map((slot) => {
          const detail = lastTestDetail(slot.gateway);
          return (
            <Panel
              key={slot.role}
              className="min-w-0"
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
                    <Row label="模型" value={modelRowText(slot.needsModel, slot.gateway.modelId)} />
                  </dl>

                  {detail ? (
                    <p className="min-w-0 text-caption break-words text-ink-tertiary">
                      最近一次测试：{detail}
                    </p>
                  ) : null}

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
          );
        })}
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

/**
 * 卡片上的模型行（MKACG-1082）。
 *
 * 必填角色（图片生成、文案）留空时不能显示成「使用网关默认」：上游确实会走默认模型，
 * 但真实出图会 404，界面上必须让人看见「没填」。不需要模型的角色（视觉理解）直说不需要。
 */
export function modelRowText(needsModel: boolean, modelId: string | null): string {
  if (modelId) return modelId;
  return needsModel ? "未填（必填）" : "不需要";
}

/**
 * 最近一次测试的「结论 · 耗时」，放在卡片右上角的标签里。
 *
 * 成功与失败都要带耗时（docs/prd/07-settings.md MUST 4、AC-07-4 的「结论与耗时」）：
 * 失败时耗时正是判断「地址不通」还是「参数不对」的依据，只给结论等于少一半信息。
 *
 * 标签只放**类别**（已连接 / 鉴权失败 / 模型不可用 / 配置错误 / 网络错误）+ 耗时，
 * 上游返回的长句走 `lastTestDetail`：整句塞进标签会在窄屏把卡片撑破，整页横向滚动
 * （AC-D-4「375×812 下五入口页面都不横向溢出」）。
 */
export function lastTestText(gateway: GatewayView): string {
  const last = gateway.lastTest;
  if (!last) return "未测试";
  const elapsed = last.ms === null ? "" : ` · ${last.ms}ms`;
  if (last.ok) return `已连接${elapsed}`;
  const head = splitLastTestReason(last.reason).head;
  return head ? `${head}${elapsed}` : `未连接${elapsed}`;
}

/**
 * 最近一次测试的详细说明：成功时是探测到的摘要，失败时是上游返回的那句话。
 *
 * 库里存的失败原因是 `类别：详情`（`src/modules/gateway/service.ts` 的 `failureLabel`），
 * 类别进标签、详情留在卡片正文里换行显示。
 */
export function lastTestDetail(gateway: GatewayView | null): string | null {
  const last = gateway?.lastTest;
  if (!last?.reason) return null;
  if (last.ok) return last.reason;
  return splitLastTestReason(last.reason).detail;
}

/** 把 `类别：详情` 拆开；格式对不上（老记录、纯长句）时只当详情，标签退回「未连接」。 */
function splitLastTestReason(reason: string | null): { head: string | null; detail: string | null } {
  if (!reason) return { head: null, detail: null };
  const index = reason.indexOf("：");
  if (index <= 0) return { head: null, detail: reason };
  return { head: reason.slice(0, index), detail: reason.slice(index + 1) || null };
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
