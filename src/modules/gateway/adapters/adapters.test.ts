import { describe, expect, it } from "vitest";
import { classifyResponse } from "./http";
import { magpieRestAdapter, parseModelCount } from "./magpie-rest";
import { magpieVisionAdapter } from "./magpie-vision";
import { buildAnthropicMessagesRequest, ANTHROPIC_VERSION } from "./anthropic-messages";
import { buildOpenAiChatRequest, openAiChatAdapter } from "./openai-chat";
import { ConnectionTestError, type ProbeTarget } from "./types";

const TARGET: ProbeTarget = {
  baseUrl: "https://gw.example.com/v1",
  apiKey: "sk-test-local-do-not-use-1234",
  modelId: "gpt-4o-mini",
};

interface FakeResponse {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

function fakeFetch(responses: FakeResponse[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("测试用例准备的响应不够用");
    return new Response(next.body ?? "", {
      status: next.status ?? 200,
      headers: next.headers ?? {},
    });
  };
  return { calls, fetchImpl: impl as unknown as typeof fetch };
}

function headersOf(init: RequestInit): Record<string, string> {
  return (init.headers ?? {}) as Record<string, string>;
}

describe("状态码与响应体的失败分类（MUST 6、AC-903-3）", () => {
  it("2xx 成功、401/403 鉴权失败、5xx 归入网络类", () => {
    expect(classifyResponse(200, "")).toBeNull();
    expect(classifyResponse(401, '{"error":"unauthorized"}')).toBe("auth");
    expect(classifyResponse(403, '{"error":"forbidden"}')).toBe("auth");
    expect(classifyResponse(500, "")).toBe("network");
    expect(classifyResponse(503, "")).toBe("network");
  });

  it("404 且响应体在说模型时归入模型类（含真实 magpie 的措辞）", () => {
    expect(
      classifyResponse(404, '{"error":{"message":"The model `group/x` does not exist"}}'),
    ).toBe("model");
    expect(
      classifyResponse(
        404,
        '{"error":{"code":null,"message":"magpie knows no model \\"group/mkacg903-unavailable\\" Name a model as provider/model (as /v1/models lists it)","type":"not_found_error"}}',
      ),
    ).toBe("model");
    expect(classifyResponse(404, '{"error":{"code":"model_not_found"}}')).toBe("model");
    expect(classifyResponse(404, '{"error":"invalid model_id: group/x"}')).toBe("model");
  });

  it("404 但正文只是在列端点（出现 models 字样）时仍是地址或参数类（回归：Base URL 多写一段）", () => {
    // 真实 magpie 对错误路径的 404 正文，唯一命中是 /v1beta/models/* 里的 models。
    const endpointList =
      '{"error":{"code":null,"message":"magpie serves /v1/chat/completions, /v1/responses, /v1/messages, /v1/systemone, /v1/images/generations, /v1/images/edits, /v1/videos, /v1/embeddings, /v1/rerank, /v1/decisions, /v1/audio/transcriptions, /v1/audio/translations, /v1/audio/speech, /v1/realtime (WebSocket) and /v1beta/models/*","param":null,"type":"not_found_error"}}';

    expect(classifyResponse(404, endpointList)).toBe("config");
  });

  it("404 没提模型时仍是地址或参数类", () => {
    expect(classifyResponse(404, "<html><body>Not Found</body></html>")).toBe("config");
    expect(classifyResponse(404, "")).toBe("config");
  });

  it("400 且响应体提到模型时归入模型类", () => {
    expect(
      classifyResponse(400, '{"error":{"message":"unsupported model: group/x"}}'),
    ).toBe("model");
  });

  it("400 没提模型时仍是地址或参数类", () => {
    expect(classifyResponse(400, '{"error":"missing parameter messages"}')).toBe("config");
  });

  it("401/403 即使响应体提到模型也归入鉴权类（MUST NOT：不把鉴权错误归错类）", () => {
    expect(classifyResponse(401, '{"error":"model not found"}')).toBe("auth");
    expect(classifyResponse(403, '{"error":"model access denied"}')).toBe("auth");
  });

  it("MKACG-1086 429 按回包文本分：额度封顶与普通限流都归网络类（不是地址或参数类）", () => {
    expect(
      classifyResponse(429, '{"error":{"message":"insufficient_quota: usage cap reached"}}'),
    ).toBe("network");
    expect(classifyResponse(429, '{"error":{"message":"rate limit exceeded"}}')).toBe("network");
  });

  it("MKACG-1086 402 归网络类，不是配置错误", () => {
    expect(classifyResponse(402, '{"error":{"message":"insufficient balance"}}')).toBe("network");
  });
});

describe("OpenAI Chat 请求拼装", () => {
  it("拼在 /chat/completions，Bearer 鉴权，最小调用 max_tokens=1", () => {
    const request = buildOpenAiChatRequest(TARGET);

    expect(request.url).toBe("https://gw.example.com/v1/chat/completions");
    expect(request.headers.authorization).toBe("Bearer sk-test-local-do-not-use-1234");
    expect(request.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(request.body ?? "")).toEqual({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "ping" }],
      max_tokens: 1,
    });
  });

  it("没有文本模型时给配置错误，而不是发出没有 model 的请求", () => {
    expect(() => buildOpenAiChatRequest({ ...TARGET, modelId: null })).toThrowError(
      ConnectionTestError,
    );
  });

  it("鉴权失败抛 auth", async () => {
    const { fetchImpl } = fakeFetch([{ status: 401, body: "unauthorized" }]);

    await expect(openAiChatAdapter.probe(TARGET, { fetchImpl })).rejects.toMatchObject({
      kind: "auth",
    });
  });

  it("模型不存在时抛模型类，文案指向模型 ID，且不回显响应体与英文原文（AC-903-1、AC-903-2）", async () => {
    const upstream =
      '{"error":{"message":"The model `group/mkacg903-missing` does not exist","code":"model_not_found"}}';
    const { fetchImpl } = fakeFetch([{ status: 404, body: upstream }]);

    const error = (await openAiChatAdapter.probe(TARGET, { fetchImpl }).catch((cause) => cause)) as
      | ConnectionTestError
      | undefined;

    expect(error).toBeInstanceOf(ConnectionTestError);
    expect(error?.kind).toBe("model");
    expect(error?.message).toContain("网关返回 404");
    expect(error?.message).toContain("模型");
    expect(error?.message).not.toContain("请求地址或参数");
    expect(error?.message).not.toContain("does not exist");
    expect(error?.message).not.toContain("mkacg903-missing");
  });

  it("404 但响应体没提模型时仍报地址或参数类", async () => {
    const { fetchImpl } = fakeFetch([{ status: 404, body: "<html>Not Found</html>" }]);

    await expect(openAiChatAdapter.probe(TARGET, { fetchImpl })).rejects.toMatchObject({
      kind: "config",
    });
  });

  it("Base URL 多写一段路径时仍报地址或参数类（回归：不回显端点清单）（AC-903-4）", async () => {
    const endpointList =
      '{"error":{"code":null,"message":"magpie serves /v1/chat/completions, /v1/responses, /v1/messages and /v1beta/models/*","type":"not_found_error"}}';
    const { fetchImpl } = fakeFetch([{ status: 404, body: endpointList }]);

    const error = (await openAiChatAdapter.probe(TARGET, { fetchImpl }).catch((cause) => cause)) as
      | ConnectionTestError
      | undefined;

    expect(error?.kind).toBe("config");
    expect(error?.message).toContain("请求地址或参数不被接受");
    expect(error?.message).not.toContain("模型");
    expect(error?.message).not.toContain("/v1beta/models");
  });
});

describe("Anthropic Messages 请求拼装", () => {
  it("拼在 /messages，x-api-key 与 anthropic-version 头", () => {
    const request = buildAnthropicMessagesRequest(TARGET);

    expect(request.url).toBe("https://gw.example.com/v1/messages");
    expect(request.headers["x-api-key"]).toBe("sk-test-local-do-not-use-1234");
    expect(request.headers["anthropic-version"]).toBe(ANTHROPIC_VERSION);
    expect(request.headers.authorization).toBeUndefined();
    expect(JSON.parse(request.body ?? "")).toEqual({
      model: "gpt-4o-mini",
      max_tokens: 1,
      messages: [{ role: "user", content: "ping" }],
    });
  });
});

describe("magpie 图片 REST 探测（docs/prd/02 magpie-rest）", () => {
  it("只探 GET <baseUrl>/models：地址与密钥，不发真实出图", async () => {
    const { calls, fetchImpl } = fakeFetch([
      { body: JSON.stringify({ data: [{ id: "group/a" }, { id: "group/b" }] }) },
    ]);

    await expect(magpieRestAdapter.probe(TARGET, { fetchImpl })).resolves.toBe(
      "图片 REST 接口可用（网关列出 2 个模型）",
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://gw.example.com/v1/models");
    expect(calls[0].init.method).toBe("GET");
    expect(headersOf(calls[0].init).authorization).toBe("Bearer sk-test-local-do-not-use-1234");
  });

  it("地址不需要模型名，模型名缺失也不影响探测", async () => {
    const { fetchImpl } = fakeFetch([{ body: JSON.stringify({ data: [] }) }]);

    await expect(
      magpieRestAdapter.probe({ ...TARGET, modelId: null }, { fetchImpl }),
    ).resolves.toBe("图片 REST 接口可用（网关列出 0 个模型）");
  });

  it("密钥无效时抛鉴权失败", async () => {
    const { fetchImpl } = fakeFetch([{ status: 401, body: '{"error":"unauthorized"}' }]);

    await expect(magpieRestAdapter.probe(TARGET, { fetchImpl })).rejects.toMatchObject({
      kind: "auth",
    });
  });

  it("402 说的是上游额度不足，不是地址写错（真实网关会因为上游余额返回 402）", async () => {
    const { fetchImpl } = fakeFetch([
      {
        status: 402,
        body: JSON.stringify({
          error: { message: "api.siliconflow.cn: 402 Payment Required: insufficient balance" },
        }),
      },
    ]);

    const error = (await magpieRestAdapter.probe(TARGET, { fetchImpl }).catch((cause) => cause)) as
      | ConnectionTestError
      | undefined;

    expect(error?.kind).toBe("network");
    expect(error?.message).toContain("402");
    expect(error?.message).toContain("额度");
    expect(error?.message).not.toContain("siliconflow");
  });

  it("MKACG-1086 429 + insufficient_quota 时测试连接报额度，不是地址或参数不被接受", async () => {
    const { fetchImpl } = fakeFetch([
      {
        status: 429,
        body: JSON.stringify({ error: { message: "insufficient_quota: usage cap reached" } }),
      },
    ]);

    const error = (await magpieRestAdapter.probe(TARGET, { fetchImpl }).catch((cause) => cause)) as
      | ConnectionTestError
      | undefined;

    expect(error?.kind).toBe("network");
    expect(error?.message).toContain("额度");
    expect(error?.message).not.toContain("请求地址或参数");
    expect(error?.message).not.toContain("insufficient_quota");
  });

  it("MKACG-1086 普通 429 时测试连接报「网关暂时不可用，请稍后重试」", async () => {
    const { fetchImpl } = fakeFetch([
      { status: 429, body: JSON.stringify({ error: { message: "rate limit exceeded" } }) },
    ]);

    const error = (await magpieRestAdapter.probe(TARGET, { fetchImpl }).catch((cause) => cause)) as
      | ConnectionTestError
      | undefined;

    expect(error?.kind).toBe("network");
    expect(error?.message).toContain("稍后重试");
    expect(error?.message).not.toContain("请求地址或参数");
  });

  it("回包不是 OpenAI 兼容的模型清单时判为配置错误", async () => {
    const { fetchImpl } = fakeFetch([{ body: "<html>ok</html>" }]);

    await expect(magpieRestAdapter.probe(TARGET, { fetchImpl })).rejects.toMatchObject({
      kind: "config",
      message: expect.stringContaining("/v1"),
    });
  });

  it("parseModelCount 只认 data 数组", () => {
    expect(parseModelCount('{"data":[{"id":"a"}]}')).toBe(1);
    expect(parseModelCount('{"data":[]}')).toBe(0);
    expect(parseModelCount('{"models":[]}')).toBeNull();
    expect(parseModelCount("not json")).toBeNull();
    expect(parseModelCount("null")).toBeNull();
  });
});

describe("magpie 图片理解 MCP 探测（docs/prd/02 magpie-vision）", () => {
  const visionTarget: ProbeTarget = {
    baseUrl: "https://magpie.example.com",
    apiKey: "sk-test-local-do-not-use-1234",
    modelId: null,
  };

  it("打到 /mcp/magpie/vision，并要求工具清单里有 analyze_image", async () => {
    const { fetchImpl, calls } = fakeFetch([
      { body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), headers: { "mcp-session-id": "v-1" } },
      {
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: { tools: [{ name: "analyze_image" }] },
        }),
      },
    ]);

    await expect(magpieVisionAdapter.probe(visionTarget, { fetchImpl })).resolves.toBe(
      "MCP 端点可用（1 个工具，含 analyze_image）",
    );
    expect(calls[0].url).toBe("https://magpie.example.com/mcp/magpie/vision");
    expect(calls[1].url).toBe("https://magpie.example.com/mcp/magpie/vision");
  });

  it("工具清单里没有 analyze_image 时判定为配置错误", async () => {
    const { fetchImpl } = fakeFetch([
      { body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }) },
      { body: JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "generate_image" }] } }) },
    ]);

    await expect(magpieVisionAdapter.probe(visionTarget, { fetchImpl })).rejects.toMatchObject({
      kind: "config",
      message: expect.stringContaining("analyze_image"),
    });
  });
});

describe("网络错误", () => {
  it("fetch 直接抛错时归入网络错误，且消息里没有密钥", async () => {
    const failingFetch = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    await expect(openAiChatAdapter.probe(TARGET, { fetchImpl: failingFetch })).rejects.toMatchObject({
      kind: "network",
      message: expect.not.stringContaining("sk-test-local-do-not-use-1234"),
    });
  });

  it("超时也是网络错误", async () => {
    const timeoutFetch = (async () => {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    }) as unknown as typeof fetch;

    await expect(openAiChatAdapter.probe(TARGET, { fetchImpl: timeoutFetch })).rejects.toMatchObject({
      kind: "network",
      message: expect.stringContaining("超时"),
    });
  });
});
