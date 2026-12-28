/**
 * 图片 REST 形状的连接测试（docs/prd/02-model-gateway.md「连接测试」）。
 *
 * 出图端点是 `POST <baseUrl>/images/edits`，但连接测试只探 `GET <baseUrl>/models`：
 * 只验「地址可达 + 密钥有效」两件事。
 *
 * 不按「模型名是否出现在清单里」判定：magpie 的 `/models` 只列文本模型，
 * 图片模型在上游别处，清单里根本没有，按它判定会把正确的配置判成模型不可用。
 * 也不发一次真实出图：那张图会真的扣额度，且单张实测 31–208 秒，连接测试等不起。
 * 模型被不被接受由出图时的失败分类给出（`UPSTREAM_REJECTED` 的模型提示）。
 */
import { sendProbe } from "./http";
import { ConnectionTestError, type ProbeDeps, type ProbeRequest, type ProbeTarget, type ProtocolAdapter } from "./types";

/** 模型清单路径：拼在网关 `baseUrl`（填到 `/v1`）后面。 */
export const MODELS_PATH = "/models";

export function buildModelsProbeRequest(target: ProbeTarget): ProbeRequest {
  return {
    url: `${target.baseUrl}${MODELS_PATH}`,
    method: "GET",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${target.apiKey}`,
    },
  };
}

/** 回包里有几个模型；不是 OpenAI 兼容的 `data: []` 时返回 null（形状不认识）。 */
export function parseModelCount(bodyText: string): number | null {
  try {
    const payload = JSON.parse(bodyText) as { data?: unknown } | null;
    const data = payload?.data;
    return Array.isArray(data) ? data.length : null;
  } catch {
    return null;
  }
}

export const magpieRestAdapter: ProtocolAdapter = {
  protocol: "magpie-rest",
  async probe(target: ProbeTarget, deps: ProbeDeps = {}): Promise<string> {
    const response = await sendProbe(buildModelsProbeRequest(target), deps);
    const count = parseModelCount(response.bodyText);
    if (count === null) {
      throw ConnectionTestError.config(
        "网关没有按 OpenAI 兼容格式返回模型清单，请检查 Base URL 是否填到 /v1",
      );
    }
    return `图片 REST 接口可用（网关列出 ${count} 个模型）`;
  },
};
