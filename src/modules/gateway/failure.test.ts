import { describe, expect, it } from "vitest";
import { IMAGE_REJECTION_COPY, describeImageFailure, describeImageRejection } from "./failure";
import { UPSTREAM_ERROR_CODES } from "./errors";

/**
 * 生图失败摘要的拼装（MKACG-902 MUST 1、MUST 3）。
 *
 * 断言分两类：给出的说明必须指向可改的配置项；说明里不得出现上游原始回包的任何片段
 * （JSON 括号、`null`、上游域名、英文错误正文）。
 */

/** 上游原始回包不该出现在界面上的片段（AC-902-1 的判定清单）。 */
const UPSTREAM_FRAGMENTS = ["null", "{", "}", "api.", "Model does not exist", "siliconflow"];

function expectNoUpstreamText(message: string): void {
  for (const fragment of UPSTREAM_FRAGMENTS) {
    expect(message).not.toContain(fragment);
  }
}

describe("上游拒绝出图时的中文说明", () => {
  it("原文在说模型时，说明指向 Agent 绑定的模型（真实失败的原文）", () => {
    const raw =
      "no image: api.siliconflow.cn: 400 Bad Request: " +
      '{"code":20012,"message":"Model does not exist. Please check it carefully.","data":null}';

    const message = describeImageRejection(raw);

    expect(message).toBe(IMAGE_REJECTION_COPY.model);
    expect(message).toContain("模型");
    expect(message).toContain("设置页");
    expectNoUpstreamText(message);
  });

  it("原文没说模型时，说明指向提示词、尺寸与提取要求", () => {
    const message = describeImageRejection("no image: invalid n, should be in [1, 1]");

    expect(message).toBe(IMAGE_REJECTION_COPY.request);
    expect(message).toContain("提取要求");
    expect(message).not.toContain("invalid n");
  });

  it("没有原文时也给出一句可操作的中文说明，不退化成「生成失败」", () => {
    expect(describeImageRejection("")).toBe(IMAGE_REJECTION_COPY.request);
  });

  it("端点清单里的 /v1beta/models/* 不算在说模型（与连接测试同一份判定）", () => {
    expect(describeImageRejection('{"message":"magpie serves /v1beta/models/*"}')).toBe(
      IMAGE_REJECTION_COPY.request,
    );
  });
});

describe("出图失败摘要（MKACG-1086）", () => {
  it("402 与带额度标记的 429 都说额度，不说请求参数", () => {
    const cases: [number, string][] = [
      [402, '{"error":{"message":"insufficient balance"}}'],
      [429, '{"error":{"message":"insufficient_quota: usage cap reached"}}'],
      [429, '{"error":{"message":"usage cap reached"}}'],
    ];
    for (const [status, body] of cases) {
      const failure = describeImageFailure(status, body);
      expect(failure.code).toBe(UPSTREAM_ERROR_CODES.auth);
      expect(failure.message).toContain("额度");
      for (const word of ["提示词", "尺寸", "画质"]) {
        expect(failure.message).not.toContain(word);
      }
      expect(failure.message).not.toContain("insufficient");
    }
  });

  it("普通 429 与 5xx 说暂时不可用、请稍后重试", () => {
    const rateLimited = describeImageFailure(429, '{"error":{"message":"rate limit exceeded"}}');
    expect(rateLimited.code).toBe(UPSTREAM_ERROR_CODES.timeout);
    expect(rateLimited.message).toContain("稍后重试");

    const server = describeImageFailure(500, "");
    expect(server.code).toBe(UPSTREAM_ERROR_CODES.timeout);
    expect(server.message).toContain("稍后重试");
  });

  it("400 才落到请求参数说明，且不回显原文", () => {
    const failure = describeImageFailure(400, '{"error":{"message":"invalid size"}}');
    expect(failure.code).toBe(UPSTREAM_ERROR_CODES.rejected);
    expect(failure.message).toBe(`${IMAGE_REJECTION_COPY.request}（HTTP 400）`);
    expect(failure.message).not.toContain("invalid size");
  });
});
