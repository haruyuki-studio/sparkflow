/**
 * 出图适配器的选择点（`adapters/types.ts` 约定：新增一种出图后端 = 加一个实现文件并在这里选）。
 *
 * 两条路径：
 * - `GENERATION_ADAPTER=mock` 走 `MockImageGenerator`（CI 与本地验收，docs/acceptance.md 第 3 节）；
 * - 其余情况按 `gateway(role='image')` 造 `MagpieImageGenerator`，没配就抛
 *   `GATEWAY_NOT_CONFIGURED`，由上层换成「请到设置页配置网关」的可读原因（PRD AC-04-6）。
 *
 * 这里不做重试和降级：上游失败原样抛出，分类由适配器负责。
 */
import { decryptSecret } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { StageError } from "@/lib/job-failure";
import { findGatewayByRole } from "@/modules/gateway/repo";
import { MagpieImageGenerator } from "./adapters/magpie-rest";
import { MockImageGenerator } from "./adapters/mock";
import { IMAGE_ERROR_CODES, type ImageGenerator } from "./adapters/types";

export interface CreateImageGeneratorOptions {
  /** `mock` 不调上游；`real` 按网关配置造 REST 适配器。 */
  adapter: "real" | "mock";
  /** `real` 时必填：网关地址与解密后的密钥。 */
  baseUrl?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
}

/** 按显式参数造一个出图器（单测与 worker 都从这里取）。 */
export function createImageGenerator(options: CreateImageGeneratorOptions): ImageGenerator {
  if (options.adapter === "mock") {
    return new MockImageGenerator();
  }
  if (!options.baseUrl || !options.apiKey) {
    throw new StageError(
      IMAGE_ERROR_CODES.gatewayNotConfigured,
      "还没有配置图片生成网关，请到设置页填写 magpie 网关地址与密钥",
    );
  }
  return new MagpieImageGenerator({
    baseUrl: options.baseUrl,
    apiKey: options.apiKey,
    fetchImpl: options.fetchImpl,
    requestTimeoutMs: options.requestTimeoutMs,
  });
}

/**
 * 按当前环境取一个能用的出图器。取不到就抛，不在执行时静默换成别的上游。
 */
export async function resolveImageGenerator(
  options: { fetchImpl?: typeof fetch } = {},
): Promise<ImageGenerator> {
  if (getEnv().GENERATION_ADAPTER === "mock") {
    return createImageGenerator({ adapter: "mock" });
  }

  const record = await findGatewayByRole("image");
  if (!record) {
    throw new StageError(
      IMAGE_ERROR_CODES.gatewayNotConfigured,
      "还没有配置图片生成网关，请到设置页填写 magpie 网关地址与密钥",
    );
  }

  let apiKey: string;
  try {
    apiKey = decryptSecret(record.apiKeyCipher);
  } catch (error) {
    logger.warn("图片生成网关密钥无法解密", { error });
    throw new StageError(
      IMAGE_ERROR_CODES.gatewayNotConfigured,
      "图片生成网关的密钥无法读取，请到设置页重新填写",
    );
  }

  return createImageGenerator({
    adapter: "real",
    baseUrl: record.baseUrl,
    apiKey,
    fetchImpl: options.fetchImpl,
  });
}
