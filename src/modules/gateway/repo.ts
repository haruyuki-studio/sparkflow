/**
 * 网关持久化（docs/prd/00-overview.md 第 7 节 `gateway`）。
 *
 * 一个角色一条记录，`role` 唯一；没有模型子表，`model_id` 直接挂在行上。
 * 这一层只做读写，加解密与业务判断在 `service.ts`。
 */
import { getDb } from "@/lib/db";

export interface GatewayRecord {
  id: string;
  role: string;
  name: string;
  protocol: string;
  baseUrl: string;
  /** 加密后的 API Key 密文；明文不落库。 */
  apiKeyCipher: string;
  /** 发给上游的模型名；magpie MCP 这类协议不需要，存 null。 */
  modelId: string | null;
  lastTestedAt: Date | null;
  lastTestOk: boolean | null;
  lastTestMs: number | null;
  lastTestReason: string | null;
}

const GATEWAY_SELECT = {
  id: true,
  role: true,
  name: true,
  protocol: true,
  baseUrl: true,
  apiKeyCipher: true,
  modelId: true,
  lastTestedAt: true,
  lastTestOk: true,
  lastTestMs: true,
  lastTestReason: true,
} as const;

export interface GatewayWriteInput {
  name: string;
  protocol: string;
  baseUrl: string;
  apiKeyCipher: string;
  modelId: string | null;
}

export async function listGateways(): Promise<GatewayRecord[]> {
  return getDb().gateway.findMany({ select: GATEWAY_SELECT });
}

export async function findGatewayByRole(role: string): Promise<GatewayRecord | null> {
  return getDb().gateway.findUnique({ where: { role }, select: GATEWAY_SELECT });
}

/** 按角色写入：同一角色再配一次就是覆盖，不会出现两条同角色的网关。 */
export async function upsertGateway(
  role: string,
  input: GatewayWriteInput,
): Promise<GatewayRecord> {
  const data = {
    name: input.name,
    protocol: input.protocol,
    baseUrl: input.baseUrl,
    apiKeyCipher: input.apiKeyCipher,
    modelId: input.modelId,
  };
  return getDb().gateway.upsert({
    where: { role },
    create: { role, ...data },
    update: data,
    select: GATEWAY_SELECT,
  });
}

/** 只更新密钥以外的东西（编辑时没填新密钥＝保留原密钥）。 */
export async function updateGatewayFields(
  role: string,
  input: Omit<GatewayWriteInput, "apiKeyCipher">,
): Promise<GatewayRecord> {
  return getDb().gateway.update({
    where: { role },
    data: {
      name: input.name,
      protocol: input.protocol,
      baseUrl: input.baseUrl,
      modelId: input.modelId,
    },
    select: GATEWAY_SELECT,
  });
}

export async function deleteGatewayRecord(role: string): Promise<void> {
  await getDb().gateway.delete({ where: { role } });
}

export interface GatewayTestOutcomeInput {
  ok: boolean;
  ms: number;
  reason: string | null;
  at: Date;
}

export async function recordTestResult(
  role: string,
  input: GatewayTestOutcomeInput,
): Promise<GatewayRecord> {
  return getDb().gateway.update({
    where: { role },
    data: {
      lastTestedAt: input.at,
      lastTestOk: input.ok,
      lastTestMs: input.ms,
      lastTestReason: input.reason,
    },
    select: GATEWAY_SELECT,
  });
}
