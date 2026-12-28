"use client";

/**
 * Agent 绑定区块（docs/prd/07-settings.md「Agent 绑定」）。
 *
 * 三个角色各一张卡：选一个同用途的网关，写一段提示词。没绑网关的卡显示「未绑定」，
 * 执行链路据此判定整条链路能不能跑。
 */
import { useState } from "react";

import { fetchJson } from "@/components/api";
import type { AgentBindingView } from "@/modules/agent-binding/view";
import type { GatewayView } from "@/modules/gateway/view";
import { AgentCard } from "./AgentCard";

interface AgentSectionProps {
  initialAgents: AgentBindingView[];
  gateways: GatewayView[];
}

export function AgentSection({ initialAgents, gateways }: AgentSectionProps) {
  const [agents, setAgents] = useState(initialAgents);
  const [notice, setNotice] = useState<string | null>(null);

  async function reload() {
    const data = await fetchJson<{ agents: AgentBindingView[] }>("/api/agents");
    setAgents(data.agents);
  }

  const unbound = agents.filter((agent) => !agent.ready);

  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-heading font-semibold text-ink">Agent 绑定</h2>
        <p className="text-footnote text-ink-tertiary">
          每个角色绑一个同用途的网关，并写一段提示词。三个都绑好才能执行任务。
        </p>
      </div>

      {unbound.length > 0 ? (
        <p className="text-footnote text-warning">
          还有 {unbound.length} 个 Agent 没有绑定网关：
          {unbound.map((agent) => agent.label).join("、")}
        </p>
      ) : null}

      {notice ? <p className="text-footnote text-ink-secondary">{notice}</p> : null}

      <div className="grid gap-3">
        {agents.map((agent) => (
          <AgentCard
            key={agent.role}
            agent={agent}
            gateways={gateways.filter((gateway) => gateway.role === agent.gatewayRole)}
            onSaved={async (text) => {
              await reload();
              setNotice(text);
            }}
          />
        ))}
      </div>
    </section>
  );
}
