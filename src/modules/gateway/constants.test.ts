import { describe, expect, it } from "vitest";

import { GATEWAY_ROLES, findGatewayRole, findProtocol } from "./constants";

/**
 * 角色对应的地址与模型约定（MKACG-1082）。
 *
 * 三个角色填 Base URL 的层级不一样，弹窗里的样例与说明都从这里取，所以这里锁两件事：
 * 1. 样例地址拼上协议路径要正好命中端点 —— 照抄样例就能连通，不用先撞一次 404；
 * 2. 模型提示与「必填」列一致 —— 必填角色给提示，不填模型的角色不给。
 */

/** 协议登记表里的端点模板 → 路径部分（去掉方法与 `<baseUrl>` 占位）。 */
function endpointPath(protocol: string): string {
  const definition = findProtocol(protocol);
  if (!definition) throw new Error(`协议未登记：${protocol}`);
  return definition.endpoint.replace(/^[A-Z]+ /, "").replace("<baseUrl>", "");
}

describe("角色地址样例", () => {
  it("样例地址拼上协议路径正好是端点，照抄就能连通", () => {
    const expected: Record<string, string> = {
      image: "https://magpie.example.com/v1/images/edits",
      vision: "https://magpie.example.com/mcp/magpie/vision",
      copy: "https://magpie.example.com/v1/chat/completions",
    };

    for (const role of GATEWAY_ROLES) {
      expect(`${role.baseUrlExample}${endpointPath(role.protocol)}`).toBe(expected[role.value]);
    }
  });

  it("视觉理解的样例不带 /v1，图片生成与文案的样例带 /v1", () => {
    expect(findGatewayRole("vision")?.baseUrlExample).toBe("https://magpie.example.com");
    expect(findGatewayRole("image")?.baseUrlExample).toMatch(/\/v1$/);
    expect(findGatewayRole("copy")?.baseUrlExample).toMatch(/\/v1$/);
  });

  it("每个角色的地址说明都写清 /v1 这一层怎么填", () => {
    for (const role of GATEWAY_ROLES) {
      expect(role.baseUrlHint, `${role.label}的地址说明`).toContain("/v1");
    }
    expect(findGatewayRole("vision")?.baseUrlHint).toContain("不要带");
    expect(findGatewayRole("image")?.baseUrlHint).toContain("填到 /v1");
    expect(findGatewayRole("copy")?.baseUrlHint).toContain("填到 /v1");
  });
});

describe("角色模型提示", () => {
  it("要填模型的角色给提示，不填模型的角色没有提示", () => {
    for (const role of GATEWAY_ROLES) {
      if (role.needsModel) {
        expect(role.modelHint, `${role.label}的模型提示`).toBeTruthy();
      } else {
        expect(role.modelHint, `${role.label}不该有模型提示`).toBeNull();
      }
    }
  });

  it("图片生成的提示说清留空会在真实出图时报错", () => {
    const hint = findGatewayRole("image")?.modelHint ?? "";
    expect(hint).toContain("留空");
    expect(hint).toContain("404");
  });
});
