import { describe, expect, it } from "vitest";
import type { GatewayView } from "@/modules/gateway/view";
import { findAgentRole } from "./constants";
import { toAgentBindingView } from "./view";

/**
 * Agent 绑定视图（docs/prd/07-settings.md「Agent 绑定」）。
 *
 * 就绪只看「有没有绑定网关」：页面据此显示「已绑定 / 未绑定」，顶部据此数还差几个。
 */

function gateway(id: string, name: string, role: GatewayView["role"]): GatewayView {
  return {
    id,
    role,
    roleLabel: role,
    name,
    protocol: "magpie-rest",
    protocolLabel: "magpie 图片 REST",
    baseUrl: `https://${id}.example.com`,
    apiKeyMask: "••••abcd",
    hasApiKey: true,
    modelId: null,
    lastTest: null,
    references: [],
  };
}

const creator = findAgentRole("image_creator");
const reviewer = findAgentRole("vision_reviewer");
if (!creator || !reviewer) throw new Error("测试依赖的角色不存在");

describe("toAgentBindingView", () => {
  it("没有绑定记录时未就绪、没有网关名、提示词为空", () => {
    const view = toAgentBindingView(creator, null, []);
    expect(view.role).toBe("image_creator");
    expect(view.gatewayRole).toBe("image");
    expect(view.gatewayRoleLabel).toBe("图片生成");
    expect(view.gatewayId).toBeNull();
    expect(view.gatewayName).toBeNull();
    expect(view.prompt).toBe("");
    expect(view.ready).toBe(false);
  });

  it("绑定了网关就是就绪，并带出网关名与提示词", () => {
    const view = toAgentBindingView(
      creator,
      {
        role: "image_creator",
        gatewayId: "gw-image",
        prompt: "按参数出图",
        updatedAt: new Date("2026-12-28T00:00:00Z"),
      },
      [gateway("gw-image", "主图片网关", "image")],
    );
    expect(view.ready).toBe(true);
    expect(view.gatewayName).toBe("主图片网关");
    expect(view.prompt).toBe("按参数出图");
    expect(view.updatedAt).toBe("2026-12-28T00:00:00.000Z");
  });

  it("绑了但网关不在候选列表里时，网关名为空而就绪仍按绑定算", () => {
    const view = toAgentBindingView(
      reviewer,
      { role: "vision_reviewer", gatewayId: "gw-gone", prompt: "评审", updatedAt: new Date() },
      [gateway("gw-image", "主图片网关", "image")],
    );
    expect(view.gatewayId).toBe("gw-gone");
    expect(view.gatewayName).toBeNull();
    expect(view.ready).toBe(true);
  });
});
