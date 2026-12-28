/**
 * Agent 绑定的持久化（docs/prd/00-overview.md 第 7 节 `agent_binding`）。
 *
 * 一个角色一条记录，`role` 唯一；`gateway_id` 可空，表示先建绑定后配网关。
 */
import { getDb } from "@/lib/db";

export interface AgentBindingRecord {
  role: string;
  gatewayId: string | null;
  prompt: string;
  updatedAt: Date;
}

const AGENT_BINDING_SELECT = {
  role: true,
  gatewayId: true,
  prompt: true,
  updatedAt: true,
} as const;

export async function listAgentBindingRecords(): Promise<AgentBindingRecord[]> {
  return getDb().agentBinding.findMany({ select: AGENT_BINDING_SELECT });
}

export async function findAgentBindingRecord(
  role: string,
): Promise<AgentBindingRecord | null> {
  return getDb().agentBinding.findUnique({
    where: { role },
    select: AGENT_BINDING_SELECT,
  });
}

export interface AgentBindingWriteInput {
  gatewayId: string | null;
  prompt: string;
}

export async function upsertAgentBindingRecord(
  role: string,
  input: AgentBindingWriteInput,
): Promise<AgentBindingRecord> {
  return getDb().agentBinding.upsert({
    where: { role },
    create: { role, gatewayId: input.gatewayId, prompt: input.prompt },
    update: { gatewayId: input.gatewayId, prompt: input.prompt },
    select: AGENT_BINDING_SELECT,
  });
}

/** 被哪些 Agent 角色引用：网关删除前的拦截依据。 */
export async function listAgentBindingRolesOf(gatewayId: string): Promise<string[]> {
  const rows = await getDb().agentBinding.findMany({
    where: { gatewayId },
    select: { role: true },
  });
  return rows.map((row) => row.role);
}
