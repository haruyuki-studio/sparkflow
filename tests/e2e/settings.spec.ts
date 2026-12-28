import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ensureAccount, loginInBrowser } from "./support/auth";

/**
 * 设置页验收（docs/prd/07-settings.md；`docs/acceptance.md` 第 2 节把设置页端到端用例命名在这里）。
 *
 * 三块都在同一页：网关三个位置、Agent 三个绑定、规则与默认参数。用例只断言用户看得见的
 * 结果 —— 卡片上的名称与掩码、下拉里能选到同用途的网关、开关刷新后仍是同一个值。
 */

const GATEWAY_ROLES = [
  { role: "image", label: "图片生成" },
  { role: "vision", label: "视觉理解" },
  { role: "copy", label: "文案" },
] as const;

const AGENT_ROLES = ["image_creator", "vision_reviewer", "copy"] as const;

/** 直接把网关写进库，省掉每条用例都点一遍弹窗；弹窗本身另有专门用例覆盖。 */
async function putGateway(
  request: APIRequestContext,
  role: string,
  input: { name: string; baseUrl: string; apiKey?: string; modelId?: string },
): Promise<void> {
  const response = await request.put(`/api/gateways/${role}`, {
    data: { apiKey: "sk-e2e-plain-key", ...input },
  });
  expect(response.status(), `保存 ${role} 网关`).toBe(200);
}

async function openSettings(page: Page): Promise<void> {
  await loginInBrowser(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "设置", level: 1 })).toBeVisible();
}

test.beforeEach(async ({ request }) => {
  await ensureAccount(request);
});

test("AC-07-1 未配置时三个网关位置都在，各给一个配置入口", async ({ page }) => {
  await openSettings(page);

  for (const { role, label } of GATEWAY_ROLES) {
    const slot = page.getByTestId(`gateway-slot-${role}`);
    await expect(slot, `${label} 位置`).toBeVisible();
    await expect(slot.getByText("未配置")).toBeVisible();
    await expect(slot.getByRole("button", { name: "配置网关" })).toBeVisible();
  }
});

test("AC-07-2 弹窗里填名称、地址与密钥，保存后卡片显示名称与掩码，密钥不回显明文", async ({
  page,
}) => {
  await openSettings(page);

  const slot = page.getByTestId("gateway-slot-image");
  await slot.getByRole("button", { name: "配置网关" }).click();

  await page.getByTestId("gateway-name").fill("e2e 图片网关");
  await page.getByTestId("gateway-base-url").fill("https://image.example.com");
  await page.getByTestId("gateway-api-key").fill("sk-e2e-plain-key");
  await page.getByTestId("gateway-model").fill("seedream-4");
  await page.getByRole("dialog").getByRole("button", { name: "保存" }).click();

  const saved = page.getByTestId("gateway-slot-image");
  await expect(saved.getByText("e2e 图片网关")).toBeVisible();
  await expect(saved.getByText("https://image.example.com")).toBeVisible();
  await expect(saved.getByText("seedream-4")).toBeVisible();
  await expect(saved.getByText("sk-e2e-plain-key")).toHaveCount(0);
});

test("AC-07-3 Agent 下拉只列同用途的网关，绑定后卡片显示已绑定", async ({ page, request }) => {
  await putGateway(request, "image", {
    name: "e2e 图片网关",
    baseUrl: "https://image.example.com",
    modelId: "seedream-4",
  });
  await putGateway(request, "copy", { name: "e2e 文案网关", baseUrl: "https://copy.example.com" });

  await openSettings(page);

  const card = page.getByTestId("agent-card-image_creator");
  await expect(page.getByTestId("agent-state-image_creator")).toHaveText("未绑定");

  const select = page.getByTestId("agent-gateway-image_creator");
  const optionLabels = await select.locator("option").allTextContents();
  expect(optionLabels).toContain("e2e 图片网关");
  expect(optionLabels).not.toContain("e2e 文案网关");

  const gatewayId = await select.locator("option", { hasText: "e2e 图片网关" }).first().getAttribute("value");
  expect(gatewayId).toBeTruthy();
  await select.selectOption(gatewayId ?? "");

  await card.getByRole("button", { name: "保存" }).click();
  await expect(page.getByTestId("agent-card-image_creator").getByText("已绑定")).toBeVisible();
});

test("AC-07-4 三个 Agent 卡片都在，未绑定时页面顶部点名还差几个", async ({ page, request }) => {
  // 前一条用例可能已经绑过网关，这里先全部解绑，让「还差几个」的计数是确定的。
  for (const role of AGENT_ROLES) {
    const response = await request.patch(`/api/agents/${role}`, { data: { gatewayId: null } });
    expect(response.status(), `解绑 ${role}`).toBe(200);
  }

  await openSettings(page);

  for (const role of AGENT_ROLES) {
    await expect(page.getByTestId(`agent-card-${role}`)).toBeVisible();
  }
  await expect(page.getByText("还有 3 个 Agent 没有绑定网关")).toBeVisible();
});

test("AC-07-5 被 Agent 使用的网关不能删，接口给出 GATEWAY_IN_USE", async ({ request }) => {
  await putGateway(request, "vision", {
    name: "e2e 视觉网关",
    baseUrl: "https://vision.example.com",
  });

  // 绑定到视觉评审 Agent（角色与用途匹配）。
  const agents = await request.get("/api/agents");
  const agentBody = (await agents.json()) as { data: { agents: { role: string }[] } };
  expect(agentBody.data.agents).toHaveLength(3);

  const gateways = await request.get("/api/gateways");
  const gatewayBody = (await gateways.json()) as {
    data: { slots: { role: string; gateway: { id: string } | null }[] };
  };
  const visionId = gatewayBody.data.slots.find((slot) => slot.role === "vision")?.gateway?.id;
  expect(visionId).toBeTruthy();

  const bound = await request.patch("/api/agents/vision_reviewer", {
    data: { gatewayId: visionId },
  });
  expect(bound.status()).toBe(200);

  const refused = await request.delete("/api/gateways/vision");
  expect(refused.status()).toBe(409);
  const refusedBody = (await refused.json()) as { error: { details?: { code?: string } } };
  expect(refusedBody.error.details?.code).toBe("GATEWAY_IN_USE");
});

test("AC-07-8 通用规则的开关刷新后仍是切换后的值", async ({ page }) => {
  await openSettings(page);

  const toggle = page.getByRole("switch", { name: "素材类型区分" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");

  await page.reload();
  await expect(page.getByRole("switch", { name: "素材类型区分" })).toHaveAttribute(
    "aria-checked",
    "false",
  );

  // 复原，避免影响后续用例看到的默认值。
  await page.getByRole("switch", { name: "素材类型区分" }).click();
});

test("AC-07-9 默认参数的文本项保存后留在输入框里", async ({ page }) => {
  await openSettings(page);

  const ratio = page.getByLabel("默认比例");
  await expect(ratio).toHaveValue("4:3");

  await ratio.fill("1:1");
  // 等写入落地再刷新：不等的话 reload 会先渲染出旧值（写请求还在路上）。
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/settings") && response.request().method() === "PATCH",
    ),
    page.getByTestId("setting-save-ratio").click(),
  ]);

  await page.reload();
  await expect(page.getByLabel("默认比例")).toHaveValue("1:1");

  // 复原，避免后续轮次看到被改过的默认值。
  await ratio.fill("4:3");
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/settings") && response.request().method() === "PATCH",
    ),
    page.getByTestId("setting-save-ratio").click(),
  ]);
});
