/**
 * 取「文案生成」的通道客户端（docs/prd/06 MUST 2：只走 `gateway(role='copy')` 的文案 Agent）。
 *
 * 与出图同一套开关：`GENERATION_ADAPTER=mock` 时返回本地 mock，单元与端到端验收不依赖真实上游；
 * 其余情况一律走网关，没配文案网关就报「文案生成网关未配置」，不拿别的通道顶上。
 */
import { getEnv } from "@/lib/env";
import type { CopyClient } from "@/modules/gateway/copy";
import { createCopyClient } from "@/modules/gateway/service";

/** mock 的原文：`tests/e2e/copy.spec.ts` 逐字比对这一份，改这里要同步改用例。 */
export const MOCK_COPY_DRAFT = {
  productNames: ["云纹桌布", "奶油云纹布"],
  materialName: "仿棉麻",
  marketingDaily: "云纹落在桌面上，安静又耐看。",
  marketingPromo: "限时活动开抢，先到先得。",
  riskNotes: {
    main: "同一张主图只放一个规格，不可叠放多件。",
    detail: "尺寸、颜色与材质可能与实物存在合理误差，介意慎拍。",
    sku: "锁定 SKU 规格图仅限下单时选定，之后不随活动更换。",
  },
} as const;

export class MockCopyClient implements CopyClient {
  async complete(): Promise<string> {
    return JSON.stringify(MOCK_COPY_DRAFT);
  }
}

export interface ResolveCopyClientOptions {
  /** 用例注入的客户端：给了就用它，不再看环境与网关配置。 */
  client?: CopyClient;
  /** 覆盖 `GENERATION_ADAPTER`：用例用它走真实网关那一条（与出图的 `resolveImageGenerator` 同一个办法）。 */
  adapter?: "real" | "mock";
  fetchImpl?: typeof fetch;
}

export async function resolveCopyClient(
  options: ResolveCopyClientOptions = {},
): Promise<CopyClient> {
  if (options.client) return options.client;
  if ((options.adapter ?? getEnv().GENERATION_ADAPTER) === "mock") return new MockCopyClient();

  return createCopyClient({ fetchImpl: options.fetchImpl });
}
