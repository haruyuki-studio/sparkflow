import { describe, expect, it } from "vitest";
import { MOCK_SCRIPT_HINTS, hasMockHint, mockDelayMs } from "./mock-script";

describe("mock 出图脚本标记", () => {
  it("整体失败标记只在提示词真的写了时才认", () => {
    expect(hasMockHint(`材质 ${MOCK_SCRIPT_HINTS.failImage}`, MOCK_SCRIPT_HINTS.failImage)).toBe(true);
    expect(hasMockHint("材质 涤纶", MOCK_SCRIPT_HINTS.failImage)).toBe(false);
    expect(hasMockHint(null, MOCK_SCRIPT_HINTS.failImage)).toBe(false);
  });

  it("读得出毫秒延时", () => {
    expect(mockDelayMs(`补充要求 ${MOCK_SCRIPT_HINTS.delayImageMs}-250`)).toBe(250);
    expect(mockDelayMs("没有标记")).toBe(0);
    expect(mockDelayMs(`${MOCK_SCRIPT_HINTS.delayImageMs}-0`)).toBe(0);
  });

  it("延时不超过 5 秒", () => {
    expect(mockDelayMs(`${MOCK_SCRIPT_HINTS.delayImageMs}-999999`)).toBe(5_000);
  });
});
