/**
 * 网关对外视图（docs/prd/00-overview.md 第 7 节 `gateway`）。
 *
 * 密钥只给掩码，明文只在服务端发请求时解密（docs/prd/02 MUST 1、7）。
 */
import { describeSecret } from "@/lib/crypto";
import { findGatewayRole, findProtocol, type GatewayRole } from "./constants";
import type { GatewayRecord } from "./repo";

export interface GatewayLastTestView {
  ok: boolean;
  /** 失败原因（上游给的中文说明或超时说明）；成功时是探测拿到的摘要。 */
  reason: string | null;
  /** 往返耗时（毫秒）。 */
  ms: number | null;
  testedAt: string | null;
}

export interface GatewayReferenceView {
  source: string;
  name: string;
}

export interface GatewayView {
  id: string;
  role: GatewayRole;
  roleLabel: string;
  name: string;
  protocol: string;
  protocolLabel: string;
  baseUrl: string;
  /** `••••` + 末 4 位；无法解密时退化为 `••••`。 */
  apiKeyMask: string;
  hasApiKey: boolean;
  modelId: string | null;
  lastTest: GatewayLastTestView | null;
  /** 引用它的 Agent；非空时不能直接删除。 */
  references: GatewayReferenceView[];
}

export function toGatewayView(
  record: GatewayRecord,
  references: GatewayReferenceView[] = [],
): GatewayView {
  const role = findGatewayRole(record.role);
  const secret = describeSecret(record.apiKeyCipher);

  return {
    id: record.id,
    role: record.role as GatewayRole,
    roleLabel: role?.label ?? record.role,
    name: record.name,
    protocol: record.protocol,
    protocolLabel: findProtocol(record.protocol)?.label ?? record.protocol,
    baseUrl: record.baseUrl,
    apiKeyMask: secret.mask,
    hasApiKey: secret.hasApiKey,
    modelId: record.modelId,
    lastTest:
      record.lastTestedAt && record.lastTestOk !== null
        ? {
            ok: record.lastTestOk,
            reason: record.lastTestReason,
            ms: record.lastTestMs,
            testedAt: record.lastTestedAt.toISOString(),
          }
        : null,
    references,
  };
}
