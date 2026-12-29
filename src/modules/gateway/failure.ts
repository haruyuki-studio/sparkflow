/**
 * 生图阶段失败的界面摘要（MKACG-902、MKACG-1086）：只说两件事 —— 发生了什么、用户该改哪一项配置。
 *
 * 上游的原始回包（JSON、英文错误正文、域名、`null`）不进数据库、不进接口响应、不进页面；
 * 它只按 `src/lib/logger.ts` 的脱敏规则写进服务端结构化日志，供排查（MUST 2）。
 *
 * 失败分类（额度 / 鉴权 / 超时 / 参数被拒）只在 `errors.ts` 的 `classifyUpstreamFailure` 里判定；
 * 本文件把分类结果说成中文，出图客户端与 mock 出图共用同一份说法（MKACG-1086 决策 3）。
 */
import { mentionsModel } from "@/modules/gateway/adapters/http";
import { QUOTA_EXCEEDED_MESSAGE, classifyUpstreamFailure } from "./errors";

/** 上游拒绝出图时的中文说明：模型与请求参数要改的是不同配置项，分开写。 */
export const IMAGE_REJECTION_COPY = {
  /** 上游原文在说模型（不存在、不支持）：要改的是 Agent 绑定的模型。 */
  model: "上游不接受这个模型，请到设置页核对该图片 Agent 绑定的模型名称",
  /** 其余拒绝：提示词、尺寸、画质等请求参数不被接受。 */
  request: "上游不接受这次提取请求（提示词、尺寸或画质不被接受），请检查该 Agent 的配置与提取要求",
} as const;

/**
 * 按上游原文挑一句中文说明。原文只参与判定（是不是在说模型），任何情况下都不回显。
 * 判定复用网关连接测试的 `mentionsModel`：同一份「上游在说模型」的判断只写一处。
 */
export function describeImageRejection(rawReason: string): string {
  return mentionsModel(rawReason) ? IMAGE_REJECTION_COPY.model : IMAGE_REJECTION_COPY.request;
}

/** 从上游回包里取错误说明：REST 把它写在 `error.message`（只用于判定与日志，不回显）。 */
export function parseErrorMessage(bodyText: string): string {
  try {
    const payload = JSON.parse(bodyText) as { error?: { message?: unknown } } | null;
    const message = payload?.error?.message;
    return typeof message === "string" ? message : "";
  } catch {
    return "";
  }
}

export interface ImageFailureCopy {
  code: string;
  message: string;
}

/**
 * 出图失败的界面摘要：错误子码与文案都从 `classifyUpstreamFailure` 来，出图客户端与 mock 共用。
 * 额度封顶（402，或带额度标记的 429）说额度，普通 429 与 5xx 说「稍后重试」，
 * 401/403 说鉴权，其余 4xx 才去猜是不是模型被拒。
 */
export function describeImageFailure(status: number, bodyText: string): ImageFailureCopy {
  const failure = classifyUpstreamFailure(status, bodyText);
  const message =
    failure.kind === "quota"
      ? QUOTA_EXCEEDED_MESSAGE
      : failure.kind === "auth"
        ? `网关鉴权失败（HTTP ${status}），请到设置页检查网关 API Key`
        : failure.kind === "timeout"
          ? "网关暂时不可用，请稍后重试"
          : describeImageRejection(parseErrorMessage(bodyText));
  return { code: failure.code, message: `${message}（HTTP ${status}）` };
}

/** 只有状态码的调用点（如下载图片失败）拿错误子码用。 */
export function imageErrorCodeOf(status: number): string {
  return classifyUpstreamFailure(status, "").code;
}

