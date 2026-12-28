/**
 * Agent 绑定模块的常量登记表（docs/prd/00-overview.md 第 7 节 `agent_binding`）。
 *
 * 三个角色固定，不由用户增删：角色决定它用哪类网关，以及提示词缺省值长什么样。
 * 旧模型的「Agent 类型 + 七个可编辑文案字段」在这里收成「角色 + 一段提示词」。
 */
import type { GatewayRole } from "@/modules/gateway/constants";

export interface AgentRoleDefinition {
  readonly value: string;
  readonly label: string;
  readonly description: string;
  /** 这个 Agent 该绑哪一类网关（`gateway.role`）。 */
  readonly gatewayRole: GatewayRole;
}

export const AGENT_ROLES = [
  {
    value: "image_creator",
    label: "图片生成 Agent",
    description: "按任务参数与素材生成成品图，并给出这一步做了什么。",
    gatewayRole: "image",
  },
  {
    value: "vision_reviewer",
    label: "视觉评审 Agent",
    description: "看图给意见：建模与电商视觉两个视角，指出明暗、图案大小、肌理轻重、底色冷暖。",
    gatewayRole: "vision",
  },
  {
    value: "copy",
    label: "文案 Agent",
    description: "产出商品名备选、材质名、日常与活动两版营销文案、风险提示。",
    gatewayRole: "copy",
  },
] as const satisfies readonly AgentRoleDefinition[];

export type AgentRole = (typeof AGENT_ROLES)[number]["value"];

export const AGENT_ROLE_VALUES = AGENT_ROLES.map((entry) => entry.value) as [
  AgentRole,
  ...AgentRole[],
];

export type AgentRoleEntry = (typeof AGENT_ROLES)[number];

export function findAgentRole(value: string): AgentRoleEntry | undefined {
  return AGENT_ROLES.find((entry) => entry.value === value);
}
