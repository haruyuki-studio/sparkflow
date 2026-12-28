/**
 * Agent 绑定对外视图（docs/prd/00-overview.md 第 7 节 `agent_binding`、第 5 步「参数确认」）。
 *
 * 就绪只看一件事：有没有绑定网关。绑了但网关角色不对属于保存时就被拦下的情况，
 * 不会留在库里，所以视图不必再表达第三种状态。
 */
import { findGatewayRole } from "@/modules/gateway/constants";
import type { GatewayView } from "@/modules/gateway/view";
import type { AgentRole } from "./constants";
import type { AgentBindingRecord } from "./repo";

export interface AgentBindingView {
  role: AgentRole;
  label: string;
  description: string;
  /** 该绑哪一类网关，界面用它过滤候选。 */
  gatewayRole: string;
  gatewayRoleLabel: string;
  gatewayId: string | null;
  gatewayName: string | null;
  prompt: string;
  /** 是否可以直接执行：绑定了网关就是就绪。 */
  ready: boolean;
  updatedAt: string | null;
}

export function toAgentBindingView(
  definition: { value: string; label: string; description: string; gatewayRole: string },
  record: AgentBindingRecord | null,
  gateways: readonly GatewayView[],
): AgentBindingView {
  const gateway = record?.gatewayId
    ? gateways.find((entry) => entry.id === record.gatewayId)
    : undefined;

  const role = findGatewayRole(definition.gatewayRole);

  return {
    role: definition.value as AgentRole,
    label: definition.label,
    description: definition.description,
    gatewayRole: definition.gatewayRole,
    gatewayRoleLabel: role?.label ?? definition.gatewayRole,
    gatewayId: record?.gatewayId ?? null,
    gatewayName: gateway?.name ?? null,
    prompt: record?.prompt ?? "",
    ready: Boolean(record?.gatewayId),
    updatedAt: record?.updatedAt.toISOString() ?? null,
  };
}
