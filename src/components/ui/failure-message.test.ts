import { describe, expect, it } from "vitest";

import { failureMessageOf } from "./failure-message";

/**
 * 向导第 3 步与任务详情共用的失败文案取法（MKACG-1086 评审阻断 2）。
 *
 * 断言的是「拿到什么形状才出一句话」：非对象、缺 message、空 message 一律不出文案，
 * 有非空字符串才照原样显示 —— 上游原文已在服务端被换成中文摘要，这里不再加工。
 */
describe("failureMessageOf", () => {
  it("失败记录里有非空 message 时原样取出", () => {
    expect(failureMessageOf({ code: "UPSTREAM_AUTH", message: "上游账户额度已用尽" })).toBe(
      "上游账户额度已用尽",
    );
  });

  it("非对象与缺 message 都返回 null", () => {
    expect(failureMessageOf(null)).toBeNull();
    expect(failureMessageOf(undefined)).toBeNull();
    expect(failureMessageOf("boom")).toBeNull();
    expect(failureMessageOf(42)).toBeNull();
    expect(failureMessageOf({ code: "UPSTREAM_AUTH" })).toBeNull();
  });

  it("message 不是字符串或是空串时返回 null", () => {
    expect(failureMessageOf({ message: 42 })).toBeNull();
    expect(failureMessageOf({ message: null })).toBeNull();
    expect(failureMessageOf({ message: "" })).toBeNull();
  });
});
