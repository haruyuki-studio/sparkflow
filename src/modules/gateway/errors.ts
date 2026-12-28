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
 * 账户额度用尽的说明（402）：要改的是上游账户余额或换一个密钥，不是网关地址与密钥本身，
 * 所以不能套用鉴权那句「请检查 API Key」—— 那样把用户指向一个本来就正确的配置项。
 * 连接测试（`adapters/http.ts`）与三条通道的执行客户端共用这一句，同一个状态码说法一致。
 */
export const QUOTA_EXCEEDED_MESSAGE = "上游账户额度不足，请联系网关管理员充值或换一个可用密钥";

/** 402 是额度问题而不是鉴权问题：调用方按它分句，不把它算进 401/403 那一类。 */
export function isQuotaExceeded(status: number): boolean {
  return status === 402;
}

/**
 * 按 HTTP 状态码分出失败类别：401/403 是鉴权；402 是额度（回答不出可用密钥，但类别仍记在
 * `auth` 上：都是「密钥这一侧不能用」，码不轻易新增）；5xx 是上游暂时不可用；
 * 其余 4xx 是请求被拒（含模型不存在）。三条通道共用，同一个码在三处意思相同。
 */
export function errorCodeForStatus(status: number): string {
  if (status === 401 || status === 403 || status === 402) return UPSTREAM_ERROR_CODES.auth;
  if (status >= 500) return UPSTREAM_ERROR_CODES.timeout;
  return UPSTREAM_ERROR_CODES.rejected;
}
