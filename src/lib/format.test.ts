import { describe, expect, it } from "vitest";

import { formatDateTime } from "./format";

describe("formatDateTime", () => {
  it("按北京时间显示，不随进程时区改变", () => {
    // 13:12 UTC 是北京时间 21:12；进程跑在 UTC 容器里也必须显示 21:12。
    expect(formatDateTime("2026-12-28T13:12:00.000Z")).toBe("12/28 21:12");
  });

  it("跨日按北京时间换日", () => {
    // 16:30 UTC 已经是北京时间的次日 00:30。
    expect(formatDateTime("2026-12-28T16:30:00.000Z")).toBe("12/29 00:30");
  });

  it("同一时刻两次格式化结果一致", () => {
    const iso = "2026-01-02T03:04:00.000Z";
    expect(formatDateTime(iso)).toBe(formatDateTime(iso));
  });

  it("非法时间返回破折号而不是抛错", () => {
    expect(formatDateTime("")).toBe("—");
    expect(formatDateTime("not-a-date")).toBe("—");
  });
});
