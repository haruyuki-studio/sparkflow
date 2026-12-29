import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:55432/test";
process.env.AUTH_SECRET ??= "test-secret-for-gateway-service-0123456789";

const findGatewayByRole = vi.hoisted(() => vi.fn());

vi.mock("./repo", () => ({
  findGatewayByRole,
  listGateways: vi.fn(),
  upsertGateway: vi.fn(),
  updateGatewayFields: vi.fn(),
  deleteGatewayRecord: vi.fn(),
  recordTestResult: vi.fn(),
}));

import { encryptSecret } from "@/lib/crypto";
import { StageError } from "@/lib/job-failure";
import { UPSTREAM_ERROR_CODES } from "./errors";
import { MagpieImageGenerator } from "./image";
import { MockImageGenerator } from "./mock";
import type { GatewayRecord } from "./repo";
import { createCopyClient, createVisionClient, resolveImageGenerator } from "./service";
import { MagpieVisionClient } from "./vision";

/**
 * 三条通道的网关解析（docs/prd/07-settings.md AC-07-3、docs/prd/04-pipeline.md MUST 7）。
 *
 * 这里只验「取哪一条记录、没配时说什么」：上游调用本身在各自文件里用脚本化 fetch 覆盖。
 * 记录层用替身，不连数据库。
 */

function record(overrides: Partial<GatewayRecord> = {}): GatewayRecord {
  return {
    id: "gw-1",
    role: "image",
    name: "主网关",
    protocol: "magpie-rest",
    baseUrl: "https://gw.example.com/v1",
    apiKeyCipher: encryptSecret("sk-plain-abcdef"),
    modelId: "seedream-4",
    lastTestedAt: null,
    lastTestOk: null,
    lastTestMs: null,
    lastTestReason: null,
    ...overrides,
  };
}

beforeEach(() => {
  findGatewayByRole.mockReset();
  findGatewayByRole.mockResolvedValue(null);
});

describe("图片生成网关的解析", () => {
  it("GENERATION_ADAPTER=mock 时给 mock 实现，不读配置", async () => {
    const generator = await resolveImageGenerator({ adapter: "mock" });

    expect(generator).toBeInstanceOf(MockImageGenerator);
    expect(findGatewayByRole).not.toHaveBeenCalled();
  });

  it("配了图片角色时给出真实出图客户端", async () => {
    findGatewayByRole.mockResolvedValue(record());

    const generator = await resolveImageGenerator({ adapter: "real" });

    expect(generator).toBeInstanceOf(MagpieImageGenerator);
    expect(findGatewayByRole).toHaveBeenCalledWith("image");
  });

  it("把网关配置的模型带给出图客户端：快照没指定模型时请求体带上它", async () => {
    findGatewayByRole.mockResolvedValue(record({ modelId: "workbuddy-ai/hy-image-3.5" }));
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ created: 1, data: [{ b64_json: Buffer.from("png").toString("base64") }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const generator = await resolveImageGenerator({ adapter: "real", fetchImpl });
    await generator.generate({
      prompt: "提取图案",
      image: "data:image/png;base64,AA==",
      size: null,
      model: null,
    });

    expect(bodies[0].model).toBe("workbuddy-ai/hy-image-3.5");
  });

  it("没配图片角色时报配置缺失，点名是图片生成，不降级出图", async () => {
    const error = (await resolveImageGenerator({ adapter: "real" }).catch(
      (cause) => cause,
    )) as StageError;

    expect(error).toBeInstanceOf(StageError);
    expect(error.code).toBe(UPSTREAM_ERROR_CODES.gatewayNotConfigured);
    expect(error.message).toContain("图片生成");
    expect(error.message).toContain("设置页");
  });

  it("密钥解不开时报配置缺失并指向设置页，不漏出 crypto 原文", async () => {
    findGatewayByRole.mockResolvedValue(record({ apiKeyCipher: "not-a-ciphertext" }));

    const error = (await resolveImageGenerator({ adapter: "real" }).catch(
      (cause) => cause,
    )) as StageError;

    expect(error).toBeInstanceOf(StageError);
    expect(error.code).toBe(UPSTREAM_ERROR_CODES.gatewayNotConfigured);
    expect(error.message).toContain("图片生成");
    expect(error.message).toContain("设置页重新填写");
    expect(error.message).not.toContain("密文");
  });
});

describe("文案网关的解析", () => {
  it("配了文案角色时给出对话客户端", async () => {
    findGatewayByRole.mockResolvedValue(
      record({ role: "copy", protocol: "openai-chat", modelId: "glm-5.3-flash" }),
    );

    const client = await createCopyClient();

    expect(client).toBeDefined();
    expect(findGatewayByRole).toHaveBeenCalledWith("copy");
  });

  it("文案没配时报的是文案这一条，不拿图片网关顶上（AC-07-3）", async () => {
    findGatewayByRole.mockImplementation(async (role: string) =>
      role === "image" ? record() : null,
    );

    const error = (await createCopyClient().catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.gatewayNotConfigured);
    expect(error.message).toContain("文案");
    expect(error.message).not.toContain("图片");
  });

  it("图片没配、文案配了时报的是图片这一条", async () => {
    findGatewayByRole.mockImplementation(async (role: string) =>
      role === "copy" ? record({ role: "copy", protocol: "openai-chat" }) : null,
    );

    const error = (await resolveImageGenerator({ adapter: "real" }).catch(
      (cause) => cause,
    )) as StageError;

    expect(error.message).toContain("图片");
    expect(error.message).not.toContain("文案");
  });
});

describe("视觉理解网关的解析", () => {
  it("配了视觉角色时给出读图客户端", async () => {
    findGatewayByRole.mockResolvedValue(
      record({ role: "vision", protocol: "magpie-vision", modelId: null }),
    );

    await expect(createVisionClient()).resolves.toBeInstanceOf(MagpieVisionClient);
  });

  it("没配视觉角色时返回 null，由调用方按「没读到图片内容」降级", async () => {
    await expect(createVisionClient()).resolves.toBeNull();
  });
});
