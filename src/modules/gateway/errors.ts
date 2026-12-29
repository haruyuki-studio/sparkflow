/**
 * 上游调用的失败分类码（docs/prd/04-pipeline.md MUST 8、docs/prd/05-image-generation.md MUST 7）。
 *
 * 这些字符串直接作为 `run.error.code` 与段落 `code` 写库，作业执行器原样记录，
 * 界面按码决定提示「改模型」「检查密钥」「稍后重试」还是「看回包格式」。
 * 出图、视觉理解、文案三条通道共用这一份：同一类故障在三处说法一致，用户不必学三套。
 */
export const UPSTREAM_ERROR_CODES = {
  /** 上游超时或暂时不可用，含下载图片失败。 */
  timeout: "UPSTREAM_TIMEOUT",
  /** 鉴权失败：401 / 403，或网关密钥读不出来。 */
  auth: "UPSTREAM_AUTH",
  /** 参数或模型不被接受（含上游 `isError` 的工具结果）。 */
  rejected: "UPSTREAM_REJECTED",
  /** 上游响应结构不符合文档约定（回包不是 JSON、缺约定的字段）。 */
  format: "UPSTREAM_FORMAT",
  /**
   * 该角色的网关还没配：执行前就该拦下，界面提示去设置页填地址与密钥（AC-04-6），
   * 不允许静默换用别的上游（docs/prd/02-model-gateway.md MUST 3）。
   */
  gatewayNotConfigured: "GATEWAY_NOT_CONFIGURED",
} as const;

export type UpstreamErrorCode = (typeof UPSTREAM_ERROR_CODES)[keyof typeof UPSTREAM_ERROR_CODES];

/**
 * 上游失败的类别：出图、视觉理解、文案、连接测试四处都按它分句，不再各自判断状态码。
 *
 * - `quota`：上游账户额度用尽或额度封顶（402，或 429 且回包带额度标记）；
 * - `auth`：401 / 403；
 * - `timeout`：5xx、普通 429（限流）与网络超时；
 * - `rejected`：其余 4xx（参数或模型不被接受）。
 */
export type UpstreamFailureKind = "quota" | "auth" | "timeout" | "rejected";

export interface UpstreamFailure {
  code: UpstreamErrorCode;
  kind: UpstreamFailureKind;
}

/**
 * 429 回包里出现这些标记（不分大小写）就说明是额度封顶而不是普通限流：
 * 上游对「用量上限」有的写 `insufficient_quota`，有的写 `usage cap` / `quota`。
 */
const QUOTA_BODY_MARKERS = ["insufficient_quota", "usage cap", "quota"] as const;

/** 回包正文是否在说额度封顶。 */
export function mentionsQuota(bodyText: string): boolean {
  const lower = bodyText.toLowerCase();
  return QUOTA_BODY_MARKERS.some((marker) => lower.includes(marker));
}

/**
 * 上游失败的唯一分类入口（MKACG-1086）：出图、视觉理解、文案、连接测试四处都调它。
 *
 * 402 是额度用尽；429 要再看回包正文 —— 带额度标记（`insufficient_quota` / `usage cap` /
 * `quota`）是账户额度封顶，记 `UPSTREAM_AUTH`（与 402 同一类「密钥这一侧不能用」，不新增码），
 * 其余 429 是普通限流，记 `UPSTREAM_TIMEOUT`（「网关暂时不可用，请稍后重试」）。
 */
export function classifyUpstreamFailure(status: number, bodyText: string): UpstreamFailure {
  if (status === 401 || status === 403) {
    return { code: UPSTREAM_ERROR_CODES.auth, kind: "auth" };
  }
  if (status === 402) {
    return { code: UPSTREAM_ERROR_CODES.auth, kind: "quota" };
  }
  if (status === 429) {
    return mentionsQuota(bodyText)
      ? { code: UPSTREAM_ERROR_CODES.auth, kind: "quota" }
      : { code: UPSTREAM_ERROR_CODES.timeout, kind: "timeout" };
  }
  if (status >= 500) {
    return { code: UPSTREAM_ERROR_CODES.timeout, kind: "timeout" };
  }
  return { code: UPSTREAM_ERROR_CODES.rejected, kind: "rejected" };
}

/**
 * 账户额度用尽的说明（402 与带额度标记的 429 共用）：要改的是上游账户的额度或等额度窗口重置，
 * 不是网关地址与密钥，也不是这次请求的参数，所以不能套用鉴权那句「请检查 API Key」。
 * 连接测试（`adapters/http.ts`）与三条通道的执行客户端共用这一句，同一种情况说法一致。
 *
 * 界面文案里不出现「提示词 / 尺寸 / 画质」：那三个词会让人误以为是这次请求的参数写错了。
 */
export const QUOTA_EXCEEDED_MESSAGE =
  "上游账户额度已用尽，请提升额度或等额度窗口重置；与请求参数无关";
