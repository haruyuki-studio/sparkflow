import { beforeAll, describe, expect, it } from "vitest";
import { encryptSecret } from "@/lib/crypto";
import type { GatewayRecord } from "./repo";
import { toGatewayView } from "./view";

/**
 * 网关对外视图（docs/prd/07-settings.md MUST 2「密钥只落库不回显」）。
 *
 * 断言的是「明文不出现在视图里」与「角色名、协议名、最近一次测试都带得出来」，
 * 这三条是页面直接渲染的内容。
 */
beforeAll(() => {
  // `toGatewayView` 走 describeSecret → secretKey → getEnv，两个变量都要过校验。
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:55432/test";
  process.env.AUTH_SECRET = "gateway-view-test-secret-0123456789abcdefghij";
});
function record(overrides: Partial<GatewayRecord> = {}): GatewayRecord {
  return {
    id: "gw-image",
    role: "image",
    name: "主图片网关",
    protocol: "magpie-rest",
    baseUrl: "https://api.example.com",
    apiKeyCipher: encryptSecret("sk-plain-abcdef"),
    modelId: "seedream-4",
    lastTestedAt: null,
    lastTestOk: null,
    lastTestMs: null,
    lastTestReason: null,
    ...overrides,
  };
}

describe("toGatewayView", () => {
  it("带出角色名与协议名，界面不必自己查表", () => {
    const view = toGatewayView(record());
    expect(view.id).toBe("gw-image");
    expect(view.role).toBe("image");
    expect(view.roleLabel).toBe("图片生成");
    expect(view.protocolLabel).toBe("magpie 图片 REST");
  });

  it("密钥只给掩码，回显里没有明文", () => {
    const view = toGatewayView(record());
    expect(view.hasApiKey).toBe(true);
    expect(view.apiKeyMask).toBe("••••cdef");
    expect(JSON.stringify(view)).not.toContain("sk-plain");
  });

  it("密文解不开时样式退化成纯掩码，但仍有密钥", () => {
    const view = toGatewayView(record({ apiKeyCipher: "not-a-cipher" }));
    expect(view.apiKeyMask).toBe("••••");
    expect(view.hasApiKey).toBe(true);
  });

  it("没测过就没有最近一次结果", () => {
    expect(toGatewayView(record()).lastTest).toBeNull();
  });

  it("测过的结果带上结论、耗时与时间", () => {
    const view = toGatewayView(
      record({
        lastTestedAt: new Date("2026-12-28T10:00:00Z"),
        lastTestOk: true,
        lastTestMs: 38,
        lastTestReason: "models=seedream-4",
      }),
    );
    expect(view.lastTest).toEqual({
      ok: true,
      reason: "models=seedream-4",
      ms: 38,
      testedAt: "2026-12-28T10:00:00.000Z",
    });
  });

  it("引用它的 Agent 原样带出，删除前的提示据此判断", () => {
    const view = toGatewayView(record(), [{ source: "agent_binding", name: "图片生成 Agent" }]);
    expect(view.references).toEqual([{ source: "agent_binding", name: "图片生成 Agent" }]);
  });
});
