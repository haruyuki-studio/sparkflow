import { beforeEach, describe, expect, it, vi } from "vitest";
import { StageError } from "@/lib/job-failure";
import { MagpieImageGenerator } from "./adapters/magpie-rest";
import { MockImageGenerator } from "./adapters/mock";
import { IMAGE_ERROR_CODES } from "./adapters/types";

/**
 * 出图器选择点（PRD AC-04-6）。
 *
 * 只验选择与失败提示：适配器自身的请求行为由 `adapters/magpie-rest.test.ts` 覆盖，
 * 这里把环境变量、网关记录与密钥解密都换成可控的值，断言「没配网关就抛可读原因、
 * 不静默换成别的上游」。
 */

const state = vi.hoisted(() => ({
  adapter: "real" as "real" | "mock",
  gateway: null as { baseUrl: string; apiKeyCipher: string } | null,
  decrypt: (): string => "sk-test",
}));

vi.mock("@/lib/env", () => ({
  getEnv: () => ({ GENERATION_ADAPTER: state.adapter }),
}));

vi.mock("@/modules/gateway/repo", () => ({
  findGatewayByRole: async () => state.gateway,
}));

vi.mock("@/lib/crypto", () => ({
  decryptSecret: () => state.decrypt(),
}));

const { createImageGenerator, resolveImageGenerator } = await import("./service");

describe("resolveImageGenerator", () => {
  beforeEach(() => {
    state.adapter = "real";
    state.gateway = null;
    state.decrypt = () => "sk-test";
  });

  it("GENERATION_ADAPTER=mock 时用 mock 适配器", async () => {
    state.adapter = "mock";

    const generator = await resolveImageGenerator();

    expect(generator).toBeInstanceOf(MockImageGenerator);
  });

  it("AC-04-6 没有配置图片网关时给出可读原因，不换成默认上游", async () => {
    const failure = await resolveImageGenerator().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(StageError);
    expect((failure as StageError).code).toBe(IMAGE_ERROR_CODES.gatewayNotConfigured);
    expect((failure as StageError).message).toContain("设置页");
  });

  it("网关已配置时用 magpie REST 适配器", async () => {
    state.gateway = { baseUrl: "https://magpie.example.com", apiKeyCipher: "cipher" };

    const generator = await resolveImageGenerator();

    expect(generator).toBeInstanceOf(MagpieImageGenerator);
  });

  it("密钥解不开时同样提示去设置页重新填写", async () => {
    state.gateway = { baseUrl: "https://magpie.example.com", apiKeyCipher: "broken" };
    state.decrypt = () => {
      throw new Error("bad key");
    };

    const failure = await resolveImageGenerator().catch((error: unknown) => error);

    expect((failure as StageError).code).toBe(IMAGE_ERROR_CODES.gatewayNotConfigured);
    expect((failure as StageError).message).toContain("设置页重新填写");
  });
});

describe("createImageGenerator", () => {
  it("real 分支缺网关地址时同样拒绝执行", () => {
    expect(() => createImageGenerator({ adapter: "real" })).toThrow(StageError);
  });
});
