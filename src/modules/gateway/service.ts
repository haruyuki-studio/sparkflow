/**
 * 网关的业务操作：按角色读写、连接测试、删除前检查引用，以及给三条通道造执行客户端
 * （视觉理解 `createVisionClient`、图片生成 `resolveImageGenerator`、文案 `createCopyClient`）。
 *
 * 一个角色一条网关（docs/prd/00-overview.md 第 7 节）。三条角色记录里没有配置的那条
 * 在列表里以「未配置」出现，页面据此提示去配置，而不是靠 404 猜。
 */
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { StageError } from "@/lib/job-failure";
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
  type GatewayRoleEntry,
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
import { MagpieChatClient, type CopyClient } from "./copy";
import { MagpieImageGenerator } from "./image";
import type { ImageGenerator } from "./image-types";
import { MockImageGenerator } from "./mock";
import { toGatewayView, type GatewayView } from "./view";
import { MagpieVisionClient } from "./vision";
import { UPSTREAM_ERROR_CODES } from "./errors";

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
  /** Base URL 的填写样例与说明：三个角色填到哪一层不一样，由角色定义给出。 */
  baseUrlExample: string;
  baseUrlHint: string;
  /** 模型输入框的提示；不需要模型的角色为 null（表单也不显示模型框）。 */
  modelHint: string | null;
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

/** 角色定义 + 这一条记录 → 设置页上的一格；列表与保存后回填共用同一份拼装。 */
async function toSlotView(
  definition: GatewayRoleEntry,
  record: GatewayRecord | undefined,
  lookup: GatewayReferenceLookup,
): Promise<GatewaySlotView> {
  return {
    role: definition.value,
    roleLabel: definition.label,
    description: definition.description,
    protocol: definition.protocol,
    protocolLabel: protocolLabelOf(definition.protocol),
    needsModel: definition.needsModel,
    baseUrlExample: definition.baseUrlExample,
    baseUrlHint: definition.baseUrlHint,
    modelHint: definition.modelHint,
    keyLabel: definition.keyLabel,
    gateway: record ? toGatewayView(record, await referencesOf(record, lookup)) : null,
  };
}

export async function listGatewaySlots(
  lookup: GatewayReferenceLookup = findGatewayReferences,
): Promise<GatewaySlotView[]> {
  const records = await listGateways();
  const byRole = new Map(records.map((record) => [record.role, record]));

  return Promise.all(
    GATEWAY_ROLES.map((definition) =>
      toSlotView(definition, byRole.get(definition.value), lookup),
    ),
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

  return toSlotView(definition, record, lookup);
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

/** 图片生成走 magpie 的 REST 接口（docs/prd/00-overview.md 第 4 节）。 */
export const IMAGE_PROTOCOL = "magpie-rest";

/** 文案走 magpie 的对话接口。 */
export const COPY_PROTOCOL = "openai-chat";

export interface ResolveImageGeneratorOptions {
  fetchImpl?: typeof fetch;
  /**
   * 走真实网关还是 mock（`GENERATION_ADAPTER`）。
   * 用例直接指定，不靠改环境变量，避免同一进程里互相串。
   */
  adapter?: "real" | "mock";
}

/**
 * 取「图片生成」角色的网关造出图客户端；`GENERATION_ADAPTER=mock` 时给 mock 实现。
 *
 * 没配这一条**不降级**：出图是整条流程的产出，缺了它没有东西可落到磁盘，
 * 所以直接抛 `GATEWAY_NOT_CONFIGURED` 让作业带着可读原因失败（docs/prd/07 AC-07-3）。
 */
export async function resolveImageGenerator(
  options: ResolveImageGeneratorOptions = {},
): Promise<ImageGenerator> {
  const adapter = options.adapter ?? getEnv().GENERATION_ADAPTER;
  if (adapter === "mock") {
    return new MockImageGenerator();
  }

  const record = await findGatewayByRole("image");
  if (!record) {
    throw new StageError(
      UPSTREAM_ERROR_CODES.gatewayNotConfigured,
      "图片生成网关未配置，请到设置页填写地址与密钥后再执行",
      { meta: { role: "image" } },
    );
  }

  let apiKey: string;
  try {
    apiKey = decryptSecret(record.apiKeyCipher);
  } catch (error) {
    // 与 createVisionClient 同一处理：解不开就是这条通道不能用，
    // 不能说成上游的错，也不能把 crypto 的原文交给用户。
    logger.warn("图片生成网关密钥无法解密", { error });
    throw new StageError(
      UPSTREAM_ERROR_CODES.gatewayNotConfigured,
      "图片生成网关的密钥无法读取，请到设置页重新填写",
      { meta: { role: "image" }, cause: error },
    );
  }

  return new MagpieImageGenerator({
    baseUrl: record.baseUrl,
    apiKey,
    model: record.modelId,
    fetchImpl: options.fetchImpl,
  });
}

export interface CreateCopyClientOptions {
  fetchImpl?: typeof fetch;
}

/**
 * 取「文案生成」角色的网关造对话客户端。
 *
 * 与出图同样不降级、也不互相顶替：没配文案网关就报文案这一条没配，
 * 不拿别的角色的地址顶上（docs/prd/07 AC-07-3 要求错误里点名是哪条通道）。
 */
export async function createCopyClient(
  options: CreateCopyClientOptions = {},
): Promise<CopyClient> {
  const record = await findGatewayByRole("copy");
  if (!record) {
    throw new StageError(
      UPSTREAM_ERROR_CODES.gatewayNotConfigured,
      "文案生成网关未配置，请到设置页填写地址、模型与密钥后再生成",
      { meta: { role: "copy" } },
    );
  }

  return new MagpieChatClient({
    baseUrl: record.baseUrl,
    apiKey: decryptSecret(record.apiKeyCipher),
    modelId: record.modelId ?? "",
    fetchImpl: options.fetchImpl,
  });
}

/** 协议的中文名，界面上与角色名分开展示：角色说用途，协议说接口形状。 */
function protocolLabelOf(protocol: GatewayProtocol): string {
  return findProtocol(protocol)?.label ?? protocol;
}
