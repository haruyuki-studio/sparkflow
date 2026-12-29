import { describe, expect, it } from "vitest";
import {
  QUOTA_EXCEEDED_MESSAGE,
  UPSTREAM_ERROR_CODES,
  classifyUpstreamFailure,
  mentionsQuota,
} from "./errors";

/**
 * 上游失败的唯一分类入口（MKACG-1086 AC-1）：出图、视觉理解、文案、连接测试四处共用。
 * 判定矩阵按契约逐行钉：402 额度；429 + insufficient_quota 额度；429 + usage cap 额度；
 * 429 + 普通限流 → 非额度（UPSTREAM_TIMEOUT）；500 → UPSTREAM_TIMEOUT；400 → UPSTREAM_REJECTED。
 */
describe("AC-1 上游失败判定矩阵", () => {
  const cases: { name: string; status: number; body: string; code: string; kind: string }[] = [
    {
      name: "402 额度用尽",
      status: 402,
      body: '{"error":{"message":"insufficient balance"}}',
      code: UPSTREAM_ERROR_CODES.auth,
      kind: "quota",
    },
    {
      name: "429 + insufficient_quota",
      status: 429,
      body: '{"error":{"message":"insufficient_quota: usage cap reached"}}',
      code: UPSTREAM_ERROR_CODES.auth,
      kind: "quota",
    },
    {
      name: "429 + usage cap",
      status: 429,
      body: '{"error":{"message":"usage cap reached for this key"}}',
      code: UPSTREAM_ERROR_CODES.auth,
      kind: "quota",
    },
    {
      name: "429 + quota 字样",
      status: 429,
      body: '{"error":{"code":"quota_exceeded"}}',
      code: UPSTREAM_ERROR_CODES.auth,
      kind: "quota",
    },
    {
      name: "429 普通限流",
      status: 429,
      body: '{"error":{"message":"rate limit exceeded, retry later"}}',
      code: UPSTREAM_ERROR_CODES.timeout,
      kind: "timeout",
    },
    {
      name: "429 空回包",
      status: 429,
      body: "",
      code: UPSTREAM_ERROR_CODES.timeout,
      kind: "timeout",
    },
    {
      name: "500 服务端故障",
      status: 500,
      body: "internal error",
      code: UPSTREAM_ERROR_CODES.timeout,
      kind: "timeout",
    },
    {
      name: "400 请求参数被拒",
      status: 400,
      body: '{"error":{"message":"invalid size"}}',
      code: UPSTREAM_ERROR_CODES.rejected,
      kind: "rejected",
    },
    {
      name: "401 鉴权失败",
      status: 401,
      body: '{"error":{"message":"invalid api key"}}',
      code: UPSTREAM_ERROR_CODES.auth,
      kind: "auth",
    },
    {
      name: "403 鉴权失败",
      status: 403,
      body: "",
      code: UPSTREAM_ERROR_CODES.auth,
      kind: "auth",
    },
  ];

  for (const item of cases) {
    it(`${item.name} → ${item.code} / ${item.kind}`, () => {
      expect(classifyUpstreamFailure(item.status, item.body)).toEqual({
        code: item.code,
        kind: item.kind,
      });
    });
  }

  it("429 只有带额度标记才算额度，不分大小写", () => {
    expect(mentionsQuota('{"error":{"message":"INSUFFICIENT_QUOTA"}}')).toBe(true);
    expect(mentionsQuota('{"error":{"message":"Rate limit exceeded"}}')).toBe(false);
    expect(classifyUpstreamFailure(429, '{"error":{"message":"INSUFFICIENT_QUOTA"}}').kind).toBe(
      "quota",
    );
  });
});

describe("AC-2 / 决策 4 额度文案", () => {
  it("额度说明讲清是上游账户额度用尽，且不出现提示词、尺寸、画质", () => {
    expect(QUOTA_EXCEEDED_MESSAGE).toContain("额度");
    expect(QUOTA_EXCEEDED_MESSAGE).toContain("重置");
    for (const word of ["提示词", "尺寸", "画质"]) {
      expect(QUOTA_EXCEEDED_MESSAGE).not.toContain(word);
    }
  });
});
