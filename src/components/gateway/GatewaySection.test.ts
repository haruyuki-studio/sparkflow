import { describe, expect, it } from "vitest";

import type { GatewayLastTestView, GatewayView } from "@/modules/gateway/view";

import { lastTestDetail, lastTestText, modelRowText } from "./GatewaySection";

/**
 * 网关卡片的最近测试结论（docs/prd/07-settings.md MUST 4、AC-07-4）。
 *
 * 两件事一起锁：
 * 1. 四类结论（已连接 / 鉴权失败 / 模型不可用 / 地址或参数错误）都要带耗时；
 * 2. 标签只放类别与耗时，上游返回的长句走详情行 —— 整句塞进标签会在 375 宽把卡片撑破、
 *    整页横向滚动（AC-D-4），这条是按验收退回意见加回来的。
 */
function gateway(lastTest: GatewayLastTestView | null): GatewayView {
  return {
    id: "gw-1",
    role: "copy",
    roleLabel: "文案生成",
    name: "文案网关",
    protocol: "openai-chat",
    protocolLabel: "OpenAI 兼容 chat",
    baseUrl: "https://copy.example.com",
    apiKeyMask: "••••abcd",
    hasApiKey: true,
    modelId: "stub-chat",
    lastTest,
    references: [],
  };
}

function lastTest(patch: Partial<GatewayLastTestView> = {}): GatewayLastTestView {
  return { ok: true, reason: null, ms: 9, testedAt: "2026-12-28T19:00:00.000Z", ...patch };
}

describe("lastTestText", () => {
  it("没测过时说未测试", () => {
    expect(lastTestText(gateway(null))).toBe("未测试");
  });

  it("测通时给出结论与耗时", () => {
    expect(lastTestText(gateway(lastTest({ ok: true, reason: "图片 REST 接口可用" })))).toBe(
      "已连接 · 9ms",
    );
  });

  it("测通但没有耗时记录时只说已连接", () => {
    expect(lastTestText(gateway(lastTest({ ok: true, ms: null })))).toBe("已连接");
  });

  it("失败结论只放类别与耗时，长句不进标签", () => {
    const reason = "鉴权失败：网关返回 401：鉴权失败，请检查 API Key";
    const text = lastTestText(gateway(lastTest({ ok: false, ms: 10, reason })));

    expect(text).toBe("鉴权失败 · 10ms");
    // 验收关注「失败时也有耗时」，别只断言子串；同时确认长句没被塞进标签。
    expect(text).toMatch(/ · \d+ms$/);
    expect(text).not.toContain("API Key");
  });

  it("网络类失败同样带耗时，没有原因时退回未连接", () => {
    expect(
      lastTestText(gateway(lastTest({ ok: false, ms: 7, reason: "网络错误：无法连接到网关" }))),
    ).toBe("网络错误 · 7ms");
    expect(lastTestText(gateway(lastTest({ ok: false, ms: 12, reason: null })))).toBe(
      "未连接 · 12ms",
    );
  });

  it("老记录里没有耗时就不硬编一个", () => {
    expect(
      lastTestText(gateway(lastTest({ ok: false, ms: null, reason: "配置错误：网关返回 404" }))),
    ).toBe("配置错误");
  });

  it("原因格式对不上（没有类别前缀）时不把整句塞进标签", () => {
    const reason = "网关返回 500 上游炸了，这句话没有类别前缀而且很长很长很长很长很长很长很长";
    expect(lastTestText(gateway(lastTest({ ok: false, ms: 8, reason })))).toBe("未连接 · 8ms");
    expect(lastTestDetail(gateway(lastTest({ ok: false, ms: 8, reason })))).toBe(reason);
  });
});

describe("lastTestDetail", () => {
  it("失败时给标签里省下的那句说明", () => {
    expect(
      lastTestDetail(
        gateway(lastTest({ ok: false, ms: 10, reason: "鉴权失败：网关返回 401：鉴权失败，请检查 API Key" })),
      ),
    ).toBe("网关返回 401：鉴权失败，请检查 API Key");
  });

  it("测通时给探测到的摘要，没测过时没有说明", () => {
    expect(
      lastTestDetail(gateway(lastTest({ ok: true, reason: "图片 REST 接口可用（网关列出 2 个模型）" }))),
    ).toBe("图片 REST 接口可用（网关列出 2 个模型）");
    expect(lastTestDetail(gateway(null))).toBeNull();
    expect(lastTestDetail(gateway(lastTest({ ok: true, reason: null })))).toBeNull();
  });

  it("类别后面没有详情时只留下类别", () => {
    expect(lastTestDetail(gateway(lastTest({ ok: false, reason: "鉴权失败：" })))).toBeNull();
  });
});

/** 卡片上的模型行（MKACG-1082）：必填角色留空时要说「未填」，不能说成「用网关默认」。 */
describe("modelRowText", () => {
  it("填了模型就显示模型名", () => {
    expect(modelRowText(true, "seedream-4")).toBe("seedream-4");
    expect(modelRowText(false, "任意模型")).toBe("任意模型");
  });

  it("必填角色留空时说未填，不说用了默认", () => {
    expect(modelRowText(true, null)).toBe("未填（必填）");
  });

  it("不需要模型的角色留空时直说不需要", () => {
    expect(modelRowText(false, null)).toBe("不需要");
  });
});
