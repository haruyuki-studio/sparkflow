import { describe, expect, it } from "vitest";
import { StageError } from "@/lib/job-failure";
import {
  COPY_RISK_KEYS,
  COPY_RISK_RULE_CODES,
  COPY_RULE_CODES,
  MagpieChatClient,
  checkCopyDraft,
  parseChatContent,
  parseCopyDraft,
  stripCodeFence,
  type CopyDraft,
} from "./copy";
import { UPSTREAM_ERROR_CODES } from "./errors";

/**
 * 文案通道（docs/prd/08-copy.md、docs/prd/02-model-gateway.md `openai-chat`）。
 *
 * 上游用脚本化 fetch 代替：验证请求形状、四类失败的中文说明、四块解析与规则校验。
 * 真实上游调用由验收记录里的一次真实生成覆盖，键不落在本文件里。
 */

const API_KEY = "sk-copy-test-key";
const BASE_URL = "https://gw.example.com/v1";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function scriptedFetch(responses: (() => Response)[]): {
  fetchImpl: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    });
    const next = responses.shift();
    if (!next) throw new Error("测试用例准备的响应不够用");
    return next();
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(payload: unknown, status = 200): () => Response {
  return () => new Response(JSON.stringify(payload), { status });
}

function textResponse(body: string, status = 200): () => Response {
  return () => new Response(body, { status });
}

function client(fetchImpl: typeof fetch) {
  return new MagpieChatClient({
    baseUrl: BASE_URL,
    apiKey: API_KEY,
    modelId: "glm-5.3-flash",
    fetchImpl,
  });
}

const MESSAGES = [{ role: "user" as const, content: "写四块文案" }];

describe("对话调用的请求形状", () => {
  it("拼在 <baseUrl>/chat/completions，Bearer 鉴权，带模型与消息", async () => {
    const { fetchImpl, calls } = scriptedFetch([
      jsonResponse({ choices: [{ message: { content: "好" } }] }),
    ]);

    await client(fetchImpl).complete(MESSAGES);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://gw.example.com/v1/chat/completions");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(calls[0].headers["content-type"]).toBe("application/json");
    expect(calls[0].body).toEqual({ model: "glm-5.3-flash", messages: MESSAGES });
  });

  it("Base URL 末尾多写斜杠也拼得出同一个地址", async () => {
    const { fetchImpl, calls } = scriptedFetch([
      jsonResponse({ choices: [{ message: { content: "好" } }] }),
    ]);

    const generator = new MagpieChatClient({
      baseUrl: `${BASE_URL}/`,
      apiKey: API_KEY,
      modelId: "glm-5.3-flash",
      fetchImpl,
    });
    await generator.complete(MESSAGES);

    expect(calls[0].url).toBe("https://gw.example.com/v1/chat/completions");
  });

  it("返回去掉首尾空白的正文", async () => {
    const { fetchImpl } = scriptedFetch([
      jsonResponse({ choices: [{ message: { content: "  四块文案  \n" } }] }),
    ]);

    await expect(client(fetchImpl).complete(MESSAGES)).resolves.toBe("四块文案");
  });
});

describe("四类失败都给中文可读原因，且不回显上游原文", () => {
  it("401 是鉴权失败，指向设置页的密钥", async () => {
    const { fetchImpl } = scriptedFetch([
      textResponse('{"error":{"message":"invalid api key"}}', 401),
    ]);

    const error = (await client(fetchImpl)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error).toBeInstanceOf(StageError);
    expect(error.code).toBe(UPSTREAM_ERROR_CODES.auth);
    expect(error.message).toContain("鉴权失败");
    expect(error.message).toContain("设置页");
    expect(error.message).not.toContain("invalid api key");
    expect(error.message).not.toContain(API_KEY);
  });

  it("402 说的是上游额度不足，不把用户指去改密钥，也不说是模型名写错", async () => {
    const { fetchImpl } = scriptedFetch([
      textResponse('{"error":{"message":"insufficient balance"}}', 402),
    ]);

    const error = (await client(fetchImpl)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.auth);
    expect(error.message).toContain("额度");
    expect(error.message).not.toContain("API Key");
    expect(error.message).not.toContain("模型");
    expect(error.message).not.toContain("insufficient balance");
  });

  it("MKACG-1086 429 + insufficient_quota 说的是额度，不指向请求参数", async () => {
    const { fetchImpl } = scriptedFetch([
      textResponse('{"error":{"message":"insufficient_quota: usage cap reached"}}', 429),
    ]);

    const error = (await client(fetchImpl)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.auth);
    expect(error.message).toContain("额度");
    expect(error.message).not.toContain("API Key");
    expect(error.message).not.toContain("insufficient_quota");
  });

  it("MKACG-1086 普通 429 说的是暂时不可用、稍后重试", async () => {
    const { fetchImpl } = scriptedFetch([
      textResponse('{"error":{"message":"rate limit exceeded"}}', 429),
    ]);

    const error = (await client(fetchImpl)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.timeout);
    expect(error.message).toContain("稍后重试");
  });

  it("5xx 是暂时不可用，请稍后重试", async () => {
    const { fetchImpl } = scriptedFetch([textResponse("upstream error", 503)]);

    const error = (await client(fetchImpl)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.timeout);
    expect(error.message).toContain("稍后重试");
  });

  it("400 是请求被拒，指向模型名称", async () => {
    const { fetchImpl } = scriptedFetch([
      textResponse('{"error":{"message":"model not supported"}}', 400),
    ]);

    const error = (await client(fetchImpl)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.rejected);
    expect(error.message).toContain("模型");
    expect(error.message).not.toContain("not supported");
  });

  it("回包不是 JSON 时归格式错误", async () => {
    const { fetchImpl } = scriptedFetch([textResponse("<html>ok</html>")]);

    await expect(client(fetchImpl).complete(MESSAGES)).rejects.toMatchObject({
      code: UPSTREAM_ERROR_CODES.format,
    });
  });

  it("只有推理过程、正文为空时提示换非推理模型", async () => {
    const { fetchImpl } = scriptedFetch([
      jsonResponse({
        choices: [{ message: { content: "", reasoning_content: "The" }, finish_reason: "length" }],
      }),
    ]);

    const error = (await client(fetchImpl)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.format);
    expect(error.message).toContain("非推理模型");
  });

  it("正文为空且没有推理内容时也归格式错误", async () => {
    const { fetchImpl } = scriptedFetch([jsonResponse({ choices: [{ message: {} }] })]);

    await expect(client(fetchImpl).complete(MESSAGES)).rejects.toMatchObject({
      code: UPSTREAM_ERROR_CODES.format,
    });
  });

  it("连接不上时说地址不可达，不说超时", async () => {
    const failingFetch = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    const error = (await client(failingFetch)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.timeout);
    expect(error.message).toContain("无法连接");
    expect(error.message).not.toContain("fetch failed");
  });

  it("超时说超时，并带上限秒数", async () => {
    const timeoutFetch = (async () => {
      const timeout = new Error("timed out");
      timeout.name = "TimeoutError";
      throw timeout;
    }) as unknown as typeof fetch;

    const error = (await client(timeoutFetch)
      .complete(MESSAGES)
      .catch((cause) => cause)) as StageError;

    expect(error.code).toBe(UPSTREAM_ERROR_CODES.timeout);
    expect(error.message).toContain("超时");
    expect(error.message).toContain("120");
  });
});

describe("回包解析", () => {
  it("取 choices[0].message.content", () => {
    expect(parseChatContent({ choices: [{ message: { content: "文字" } }] })).toBe("文字");
  });

  it("结构不对时返回 null", () => {
    expect(parseChatContent(null)).toBeNull();
    expect(parseChatContent({})).toBeNull();
    expect(parseChatContent({ choices: [] })).toBeNull();
    expect(parseChatContent({ choices: [{ message: { content: 42 } }] })).toBeNull();
  });
});

const VALID_DRAFT: CopyDraft = {
  productNames: ["星野灯影", "星野灯影集"],
  materialName: "棉麻布",
  marketingDaily: "放在书桌上，晚上开灯就是一片星空。",
  marketingPromo: "限时上新，第二件半价。",
  riskNotes: {
    main: "同一张主图只放一件，不叠放多件。",
    detail: "手工制品存在轻微色差，介意慎拍。",
    sku: "锁定 SKU 规格图下单后不再更换。",
  },
};

describe("四块文案的解析", () => {
  it("认 JSON 里的五个字段", () => {
    expect(parseCopyDraft(JSON.stringify(VALID_DRAFT))).toEqual(VALID_DRAFT);
  });

  it("剥掉 ```json 围栏", () => {
    const text = `\`\`\`json\n${JSON.stringify(VALID_DRAFT)}\n\`\`\``;
    expect(parseCopyDraft(text)).toEqual(VALID_DRAFT);
  });

  it("剥围栏时保留正文，不把围栏当内容", () => {
    expect(stripCodeFence("```json\n{\"a\":1}\n```")).toBe('{"a":1}');
    expect(stripCodeFence("  {\"a\":1}  ")).toBe('{"a":1}');
  });

  it("认 snake_case 的字段名", () => {
    const text = JSON.stringify({
      product_names: VALID_DRAFT.productNames,
      material_name: VALID_DRAFT.materialName,
      marketing_daily: VALID_DRAFT.marketingDaily,
      marketing_promo: VALID_DRAFT.marketingPromo,
      risk_notes: VALID_DRAFT.riskNotes,
    });

    expect(parseCopyDraft(text)).toEqual(VALID_DRAFT);
  });

  it("前后夹着说明文字时只取中间的 JSON 对象", () => {
    const text = `好的，以下是四块文案：\n${JSON.stringify(VALID_DRAFT)}\n希望有帮助。`;

    expect(parseCopyDraft(text)).toEqual(VALID_DRAFT);
  });

  it("缺块时抛格式错误，并点名缺哪几块", () => {
    const text = JSON.stringify({
      ...VALID_DRAFT,
      riskNotes: { main: VALID_DRAFT.riskNotes.main, detail: VALID_DRAFT.riskNotes.detail },
    });

    const error = (() => {
      try {
        parseCopyDraft(text);
        return null;
      } catch (cause) {
        return cause as StageError;
      }
    })();

    expect(error?.code).toBe(UPSTREAM_ERROR_CODES.format);
    expect(error?.message).toContain("riskNotes.sku");
  });

  it("没有 JSON 对象、JSON 非法、内容为空时都抛格式错误", () => {
    for (const text of ["", "   ", "这次没法生成", "{\"a\":", "[1,2,3]"]) {
      expect(() => parseCopyDraft(text)).toThrowError(StageError);
    }
  });
});

describe("四块文案的规则校验（docs/prd/08 AC-06-1 ~ AC-06-3）", () => {
  it("合规时没有问题项", () => {
    expect(checkCopyDraft(VALID_DRAFT)).toEqual([]);
  });

  it("商品名要两个备选", () => {
    const issues = checkCopyDraft({ ...VALID_DRAFT, productNames: ["星野灯影"] });

    expect(issues.map((issue) => issue.code)).toContain(COPY_RULE_CODES.productNameCount);
  });

  it("商品名要一个四字一个五字", () => {
    const issues = checkCopyDraft({ ...VALID_DRAFT, productNames: ["星野灯", "星野灯影集"] });

    expect(issues.map((issue) => issue.code)).toContain(COPY_RULE_CODES.productNameLength);
  });

  it("材质名要三个字", () => {
    const issues = checkCopyDraft({ ...VALID_DRAFT, materialName: "棉麻" });

    expect(issues.map((issue) => issue.code)).toContain(COPY_RULE_CODES.materialNameLength);
  });

  it("材质名不许出现皮、革、膜、硅", () => {
    const issues = checkCopyDraft({ ...VALID_DRAFT, materialName: "真皮面" });

    expect(issues.map((issue) => issue.code)).toContain(COPY_RULE_CODES.materialNameBannedChar);
  });

  it("营销文案要日常版与活动版两份", () => {
    const issues = checkCopyDraft({ ...VALID_DRAFT, marketingPromo: "  " });

    expect(issues.map((issue) => issue.code)).toContain(COPY_RULE_CODES.marketingEmpty);
  });

  it("活动版要带限时卖点", () => {
    const issues = checkCopyDraft({ ...VALID_DRAFT, marketingPromo: "放在书桌上很好看。" });

    expect(issues.map((issue) => issue.code)).toContain(COPY_RULE_CODES.promoUrgency);
  });

  it("风险提示三节各要写一句，缺哪节就按节报错（AC-F07-1）", () => {
    for (const key of COPY_RISK_KEYS) {
      const riskNotes = { ...VALID_DRAFT.riskNotes };
      riskNotes[key] = "";

      const issues = checkCopyDraft({ ...VALID_DRAFT, riskNotes });

      expect(issues.map((issue) => issue.code)).toContain(COPY_RISK_RULE_CODES[key]);
    }
  });

  it("多处不合规时一次全部列出，不用改一处再被拦一处", () => {
    const issues = checkCopyDraft({
      productNames: ["星野灯"],
      materialName: "真皮面",
      marketingDaily: "",
      marketingPromo: "",
      riskNotes: { main: "", detail: "", sku: "" },
    });

    expect(issues.map((issue) => issue.code).sort()).toEqual(
      [
        COPY_RULE_CODES.productNameCount,
        COPY_RULE_CODES.materialNameBannedChar,
        COPY_RULE_CODES.marketingEmpty,
        COPY_RISK_RULE_CODES.main,
        COPY_RISK_RULE_CODES.detail,
        COPY_RISK_RULE_CODES.sku,
      ].sort(),
    );
  });
});
