/**
 * 「这个网关被哪些 Agent 引用」的查询点（docs/prd/00-overview.md 第 7 节 `agent_binding`）。
 *
 * 表是自己的，查询就放在自己模块里；`gateway/references.ts` 只做转接，
 * 网关模块因此不依赖 Agent 模块的内部结构。
 */
import { findAgentRole } from "./constants";
import { listAgentBindingRolesOf } from "./repo";

export interface AgentReference {
  source: string;
  name: string;
}

export type AgentReferenceLookup = (gatewayId: string) => Promise<AgentReference[]>;

export const findAgentReferencesForGateway: AgentReferenceLookup = async (gatewayId) => {
  const roles = await listAgentBindingRolesOf(gatewayId);
  return roles.map((role) => ({
    source: "agent",
    name: findAgentRole(role)?.label ?? role,
  }));
};
