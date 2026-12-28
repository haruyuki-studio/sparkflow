import { describe, expect, it } from "vitest";
import { normalizeBaseUrl, saveGatewaySchema } from "./schema";

/**
 * 网关写入参数（docs/prd/07-settings.md「模型网关」）。
 *
 * 两条边界值得单测：末尾斜杠会被拼成 `//chat/completions`；模型名允许为空，
 * 但空串要落成 null 而不是 `""`，否则「使用网关默认」这类判断会漏。
 */
describe("normalizeBaseUrl", () => {
  it("去首尾空白与末尾斜杠", () => {
    expect(normalizeBaseUrl("  https://api.example.com/  ")).toBe("https://api.example.com");
    expect(normalizeBaseUrl("https://api.example.com///")).toBe("https://api.example.com");
  });

  it("路径中间的斜杠不动", () => {
    expect(normalizeBaseUrl("https://api.example.com/v1/")).toBe("https://api.example.com/v1");
  });
});

describe("saveGatewaySchema", () => {
  it("接受 http(s) 地址并把地址规整成无尾斜杠", () => {
    const parsed = saveGatewaySchema.parse({
      name: " 图片网关 ",
      baseUrl: "https://api.example.com/",
      apiKey: "sk-key",
      modelId: "seedream-4",
    });
    expect(parsed.name).toBe("图片网关");
    expect(parsed.baseUrl).toBe("https://api.example.com");
    expect(parsed.modelId).toBe("seedream-4");
  });

  it("模型名留空落成 null（magpie MCP 这类协议不需要模型名）", () => {
    expect(saveGatewaySchema.parse({ name: "a", baseUrl: "https://a.com", modelId: "" }).modelId).toBeNull();
    expect(saveGatewaySchema.parse({ name: "a", baseUrl: "https://a.com" }).modelId).toBeUndefined();
  });

  it("密钥可以不给：编辑时留空表示保留原密钥，由服务层判定新建必填", () => {
    expect(saveGatewaySchema.safeParse({ name: "a", baseUrl: "https://a.com" }).success).toBe(true);
  });

  it("拒绝空名称、非 http(s) 地址与空密钥", () => {
    expect(saveGatewaySchema.safeParse({ name: " ", baseUrl: "https://a.com" }).success).toBe(false);
    expect(saveGatewaySchema.safeParse({ name: "a", baseUrl: "ftp://a.com" }).success).toBe(false);
    expect(
      saveGatewaySchema.safeParse({ name: "a", baseUrl: "https://a.com", apiKey: " " }).success,
    ).toBe(false);
  });
});
