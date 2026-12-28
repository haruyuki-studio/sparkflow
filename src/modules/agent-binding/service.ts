/**
 * Agent 绑定的业务操作：列表、保存、恢复默认提示词。
 *
 * 一个角色一条绑定（docs/prd/00-overview.md 第 7 节）。绑定只记「用哪个网关 + 提示词」，
 * 网关角色必须和 Agent 角色的用途对上，否则执行时会拿错能力。
 */
import { AppError } from "@/lib/errors";
import { findGatewayRole } from "@/modules/gateway/constants";
import { listGatewayViews } from "@/modules/gateway/service";
import type { GatewayView } from "@/modules/gateway/view";
import { AGENT_ROLES, findAgentRole, type AgentRole } from "./constants";
import { defaultPromptOf } from "./defaults";
import { findAgentBindingRecord, upsertAgentBindingRecord } from "./repo";
import type { SaveAgentBindingInput } from "./schema";
import { toAgentBindingView, type AgentBindingView } from "./view";

function requireAgentRole(role: string) {
  const definition = findAgentRole(role);
  if (!definition) {
    throw AppError.notFound("Agent 角色不存在", { code: "AGENT_ROLE_NOT_FOUND", role });
  }
  return definition;
}

/** 三个角色都在列表里；没建过绑定的角色也出现，提示词取缺省值。 */
export async function listAgentBindingViews(
  gateways?: GatewayView[],
): Promise<AgentBindingView[]> {
  const available = gateways ?? (await listGatewayViews());
  return Promise.all(
    AGENT_ROLES.map(async (definition) =>
      toAgentBindingView(definition, await findAgentBindingRecord(definition.value), available),
    ),
  );
}

/**
 * 保存绑定。
 *
 * 未给 `prompt` 时保留原提示词，首次保存则用缺省值 —— 界面只在用户改过提示词时才提交它。
 */
export async function saveAgentBinding(
  role: string,
  input: SaveAgentBindingInput,
  gateways?: GatewayView[],
): Promise<AgentBindingView> {
  const definition = requireAgentRole(role);
  const existing = await findAgentBindingRecord(definition.value);
  const gatewayId = input.gatewayId ?? null;

  if (gatewayId) {
    const available = gateways ?? (await listGatewayViews());
    const gateway = available.find((entry) => entry.id === gatewayId);
    if (!gateway) {
      throw AppError.validationFailed("选择的网关不存在", {
        code: "AGENT_GATEWAY_NOT_FOUND",
        gatewayId,
      });
    }
    if (gateway.role !== definition.gatewayRole) {
      throw AppError.validationFailed("网关用途与 Agent 角色不匹配", {
        code: "AGENT_GATEWAY_ROLE_MISMATCH",
        expected: findGatewayRole(definition.gatewayRole)?.label ?? definition.gatewayRole,
        actual: gateway.roleLabel,
      });
    }
  }

  const prompt = input.prompt ?? existing?.prompt ?? defaultPromptOf(definition.value);

  await upsertAgentBindingRecord(definition.value, { gatewayId, prompt });

  return toAgentBindingView(
    definition,
    await findAgentBindingRecord(definition.value),
    gateways ?? (await listGatewayViews()),
  );
}

/** 恢复默认只重置提示词，不动网关绑定：用户抱怨的是文案而不是配置。 */
export async function resetAgentBinding(
  role: string,
  gateways?: GatewayView[],
): Promise<AgentBindingView> {
  const definition = requireAgentRole(role);
  const existing = await findAgentBindingRecord(definition.value);

  await upsertAgentBindingRecord(definition.value, {
    gatewayId: existing?.gatewayId ?? null,
    prompt: defaultPromptOf(definition.value),
  });

  return toAgentBindingView(
    definition,
    await findAgentBindingRecord(definition.value),
    gateways ?? (await listGatewayViews()),
  );
}

/** 执行前取快照：三个角色必须都绑好网关，否则整条链路没法跑（MUST 2）。 */
export async function requireReadyAgentBindings(): Promise<Record<AgentRole, string>> {
  const views = await listAgentBindingViews();
  const missing = views.filter((view) => !view.ready);

  if (missing.length > 0) {
    throw new AppError("CONFLICT", "还有 Agent 没有绑定网关，请先到设置页配置", {
      details: {
        code: "AGENT_NOT_READY",
        roles: missing.map((view) => view.role),
      },
    });
  }

  return Object.fromEntries(views.map((view) => [view.role, view.prompt])) as Record<
    AgentRole,
    string
  >;
}
