/**
 * 网关的业务操作：按角色读写、连接测试、删除前检查引用、给视觉角色造执行客户端。
 *
 * 一个角色一条网关（docs/prd/00-overview.md 第 7 节）。三条角色记录里没有配置的那条
 * 在列表里以「未配置」出现，页面据此提示去配置，而不是靠 404 猜。
 */
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { runConnectionTest, type ConnectionTestResult } from "./connection";
import {
  CONNECTION_FAILURE_LABELS,
  GATEWAY_ROLES,
  findGatewayRole,
  findProtocol,
  type ConnectionFailureKind,
  type GatewayProtocol,
  type GatewayRole,
} from "./constants";
import { findGatewayReferences, type GatewayReferenceLookup } from "./references";
import {
  deleteGatewayRecord,
  findGatewayByRole,
  listGateways,
  recordTestResult,
  updateGatewayFields,
  upsertGateway,
  type GatewayRecord,
} from "./repo";
import type { SaveGatewayInput } from "./schema";
import { toGatewayView, type GatewayView } from "./view";
import { MagpieVisionClient } from "./vision";

/** 一个角色在设置页上的位置：配过就有 `gateway`，没配过就是 null。 */
export interface GatewaySlotView {
  role: GatewayRole;
  roleLabel: string;
  description: string;
  /** 这个角色固定使用的接口形状，配置表单只作说明。 */
  protocol: string;
  protocolLabel: string;
  /** 表单是否要填模型名、密钥字段怎么叫，都由角色定义决定。 */
  needsModel: boolean;
  keyLabel: string;
  gateway: GatewayView | null;
}

function requireRole(role: string) {
  const definition = findGatewayRole(role);
  if (!definition) {
    throw AppError.notFound("网关角色不存在", { code: "GATEWAY_ROLE_NOT_FOUND", role });
  }
  return definition;
}

async function referencesOf(
  record: GatewayRecord,
  lookup: GatewayReferenceLookup,
): Promise<{ source: string; name: string }[]> {
  const references = await lookup(record.id);
  return references.map((entry) => ({ source: entry.source, name: entry.name }));
}

export async function listGatewaySlots(
  lookup: GatewayReferenceLookup = findGatewayReferences,
): Promise<GatewaySlotView[]> {
  const records = await listGateways();
  const byRole = new Map(records.map((record) => [record.role, record]));

  return Promise.all(
    GATEWAY_ROLES.map(async (definition) => {
      const record = byRole.get(definition.value);
      return {
        role: definition.value,
        roleLabel: definition.label,
        description: definition.description,
        protocol: definition.protocol,
        protocolLabel: protocolLabelOf(definition.protocol),
        needsModel: definition.needsModel,
        keyLabel: definition.keyLabel,
        gateway: record
          ? toGatewayView(record, await referencesOf(record, lookup))
          : null,
      } satisfies GatewaySlotView;
    }),
  );
}

/** 只返回配过的网关，顺序按角色登记表，供 Agent 绑定选网关用。 */
export async function listGatewayViews(
  lookup: GatewayReferenceLookup = findGatewayReferences,
): Promise<GatewayView[]> {
  const slots = await listGatewaySlots(lookup);
  return slots.flatMap((slot) => (slot.gateway ? [slot.gateway] : []));
}

export async function getGatewayView(
  role: string,
  lookup: GatewayReferenceLookup = findGatewayReferences,
): Promise<GatewayView> {
  const record = await findGatewayByRole(role);
  if (!record) {
    throw AppError.notFound("网关尚未配置", { code: "GATEWAY_NOT_CONFIGURED", role });
  }
  return toGatewayView(record, await referencesOf(record, lookup));
}

/**
 * 保存某个角色的网关：没配过就建，配过就覆盖。
 *
 * 接口形状取自角色登记表，不接受调用方指定 —— 角色决定用途，用途决定协议。
 * 编辑时 `apiKey` 留空表示保留原密钥（界面上只显示掩码，没法回填明文）。
 */
export async function saveGateway(
  role: string,
  input: SaveGatewayInput,
  lookup: GatewayReferenceLookup = findGatewayReferences,
): Promise<GatewaySlotView> {
  const definition = requireRole(role);
  const existing = await findGatewayByRole(role);
  const modelId = input.modelId ?? null;

  if (!existing && !input.apiKey) {
    throw AppError.validationFailed("首次配置网关必须填写 API Key", {
      code: "GATEWAY_API_KEY_REQUIRED",
      role,
    });
  }

  const record = input.apiKey
    ? await upsertGateway(role, {
        name: input.name,
        protocol: definition.protocol,
        baseUrl: input.baseUrl,
        apiKeyCipher: encryptSecret(input.apiKey),
        modelId,
      })
    : await updateGatewayFields(role, {
        name: input.name,
        protocol: definition.protocol,
        baseUrl: input.baseUrl,
        modelId,
      });

  return {
    role: definition.value,
    roleLabel: definition.label,
    description: definition.description,
    protocol: definition.protocol,
    protocolLabel: protocolLabelOf(definition.protocol),
    needsModel: definition.needsModel,
    keyLabel: definition.keyLabel,
    gateway: toGatewayView(record, await referencesOf(record, lookup)),
  };
}

/** 删除前先问引用方：被 Agent 绑定用着就拒绝，避免删完 Agent 静默失效。 */
export async function deleteGateway(
  role: string,
  lookup: GatewayReferenceLookup = findGatewayReferences,
): Promise<void> {
  requireRole(role);
  const record = await findGatewayByRole(role);
  if (!record) {
    throw AppError.notFound("网关尚未配置", { code: "GATEWAY_NOT_CONFIGURED", role });
  }

  const references = await referencesOf(record, lookup);
  if (references.length > 0) {
    throw new AppError("CONFLICT", "这个网关正在被 Agent 使用，请先解绑", {
      details: { code: "GATEWAY_IN_USE", references },
    });
  }

  await deleteGatewayRecord(role);
}

export interface GatewayTestResponse {
  role: GatewayRole;
  result: ConnectionTestResult;
  lastTestedAt: string;
  lastTestMs: number;
}

function decryptGatewayKey(record: GatewayRecord): string {
  try {
    return decryptSecret(record.apiKeyCipher);
  } catch (error) {
    logger.error("网关密钥无法解密", { error });
    throw new AppError("UPSTREAM_FAILED", "网关密钥无法解密，请到设置页重新填写 API Key", {
      details: { code: "GATEWAY_KEY_UNREADABLE" },
    });
  }
}

/** 连接测试：真实请求一次上游，把结论与耗时写回这一行（MUST 6）。 */
export async function testGatewayConnection(
  role: string,
): Promise<GatewayTestResponse> {
  requireRole(role);
  const record = await findGatewayByRole(role);
  if (!record) {
    throw AppError.notFound("网关尚未配置", { code: "GATEWAY_NOT_CONFIGURED", role });
  }

  const apiKey = decryptGatewayKey(record);
  const startedAt = Date.now();
  const result = await runConnectionTest({
    protocol: record.protocol,
    baseUrl: record.baseUrl,
    apiKey,
    modelId: record.modelId,
  });
  const lastTestMs = Date.now() - startedAt;
  const testedAt = new Date();

  await recordTestResult(role, {
    ok: result.ok,
    ms: lastTestMs,
    reason: result.ok ? result.message : failureLabel(result),
    at: testedAt,
  });

  return {
    role: record.role as GatewayRole,
    result,
    lastTestedAt: testedAt.toISOString(),
    lastTestMs,
  };
}

/** 失败时存的不是上游原文，而是类别说法；界面按类别决定要不要提示改模型。 */
function failureLabel(result: ConnectionTestResult): string {
  if (result.outcome === "ok") return result.message;
  const label = CONNECTION_FAILURE_LABELS[result.outcome as ConnectionFailureKind];
  return label ? `${label}：${result.message}` : result.message;
}

/** 视觉理解走 `magpie-vision`（docs/prd/00-overview.md 第 4 节）。 */
export const VISION_PROTOCOL = "magpie-vision";

export interface CreateVisionClientOptions {
  fetchImpl?: typeof fetch;
}

/**
 * 取「视觉理解」角色的网关造一个执行客户端；没配置或密钥解不开时返回 null，
 * 由调用方按「没读到图片内容」降级，而不是让整条链路失败。
 */
export async function createVisionClient(
  options: CreateVisionClientOptions = {},
): Promise<MagpieVisionClient | null> {
  const record = await findGatewayByRole("vision");
  if (!record) return null;

  let apiKey: string;
  try {
    apiKey = decryptSecret(record.apiKeyCipher);
  } catch (error) {
    logger.warn("视觉网关密钥无法解密，跳过读图", { error });
    return null;
  }

  return new MagpieVisionClient({
    baseUrl: record.baseUrl,
    apiKey,
    fetchImpl: options.fetchImpl,
  });
}

/** 协议的中文名，界面上与角色名分开展示：角色说用途，协议说接口形状。 */
function protocolLabelOf(protocol: GatewayProtocol): string {
  return findProtocol(protocol)?.label ?? protocol;
}
