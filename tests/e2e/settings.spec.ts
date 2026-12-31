import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ensureAccount, loginInBrowser } from "./support/auth";
import { pickAsset } from "./support/acceptance";

/**
 * 设置页验收（docs/prd/07-settings.md；`docs/acceptance.md` 第 2 节把设置页端到端用例命名在这里）。
 *
 * 七块都在同一页，按固定顺序排：外观 → 模型网关 → Agent 绑定 → 通用规则 → 功能开关 →
 * 默认参数 → 演示数据。用例只断言用户看得见的结果 —— 卡片的名称与掩码、下拉里能选到同用途的
 * 网关、开关与主题刷新后仍是切换后的值、测试连接留下状态与耗时、默认参数落到新建任务的预填值。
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

/** 读两个令牌值：换主题只该动强调色，底色不动。 */
async function readThemeTokens(page: Page): Promise<{ accent: string; bg: string }> {
  return page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      accent: style.getPropertyValue("--accent-strong").trim(),
      bg: style.getPropertyValue("--bg").trim(),
    };
  });
}

/** 主题切换的截图落在这里，作为「三套主题只换强调色」的验收证据。 */
const shots = path.join("test-results", "shots");

/** 1×1 的 PNG：只要能过魔数判定即可，用例不比对像素。 */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** 上传一张真图当素材：新建任务要挑一格真素材才走得下去。 */
async function uploadMotif(request: APIRequestContext, suffix: string): Promise<{ id: string; name: string }> {
  const name = `图案源图 ${suffix}`;
  const response = await request.post("/api/assets", {
    multipart: {
      file: { name: `${suffix}-motif.png`, mimeType: "image/png", buffer: PNG_1X1 },
      name,
      kind: "motif",
    },
  });
  expect(response.status(), "上传图案源图应成功").toBe(201);
  const body = (await response.json()) as { data: { asset: { id: string; name: string } } };
  return body.data.asset;
}

/**
 * 本地桩网关：三条通道各给一个能通的端点。
 *
 * 真实地址打不通的环境里也要能验收「测试连接」这条链路，所以起一个本地服务，
 * 按各通道的连接测试要求应答：REST 列模型、MCP 走 `initialize` + `tools/list`、chat 回一条消息。
 */
async function startStubGateway(
  options: { modelMissing?: boolean; quotaReply?: boolean } = {},
): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = request.url ?? "";
      const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
        response.writeHead(status, { "content-type": "application/json", ...headers });
        response.end(JSON.stringify(payload));
      };

      // 额度封顶：任何请求都回 429 + 额度标记（MKACG-1086 AC-3）。
      if (options.quotaReply) {
        send(429, { error: { message: "insufficient_quota: usage cap reached" } });
        return;
      }
      if (request.method === "GET" && url.startsWith("/models")) {
        // 让上游返回模型类失败：正文里带独立成词的 model，判定为「模型不可用」。
        if (options.modelMissing) {
          send(404, { error: { message: "model stub-model not found" } });
          return;
        }
        send(200, { data: [{ id: "stub-model" }] });
        return;
      }
      if (request.method === "POST" && url.startsWith("/mcp/magpie/vision")) {
        const body = Buffer.concat(chunks).toString("utf8");
        const method = (JSON.parse(body || "{}") as { method?: string }).method;
        if (method === "tools/list") {
          send(200, { jsonrpc: "2.0", id: 2, result: { tools: [{ name: "analyze_image" }] } });
          return;
        }
        send(
          200,
          { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "stub" } } },
          { "mcp-session-id": "stub-session" },
        );
        return;
      }
      if (request.method === "POST" && url.startsWith("/chat/completions")) {
        send(200, { choices: [{ index: 0, message: { role: "assistant", content: "ok" } }] });
        return;
      }
      send(404, { error: "stub gateway 没有这个路由" });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** 等设置写入落地：不等的话紧跟的 reload 会先渲染出旧值（写请求还在路上）。 */
function settingsWrite(page: Page) {
  return page.waitForResponse(
    (response) => response.url().includes("/api/settings") && response.request().method() === "PATCH",
  );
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

/**
 * MKACG-1082：三个角色的地址层级与模型必填不一样，弹窗要按角色给出样例与提示。
 * 视觉理解的地址不带 `/v1`（带上连接测试 404），图片生成与文案要带；图片生成的模型必填。
 */
test("MKACG-1082 弹窗按角色给地址样例与模型提示：视觉不带 /v1、图片模型必填", async ({ page }) => {
  await openSettings(page);

  // 前面的用例可能已经存过网关，此时入口按钮叫「编辑」；两种都要能点开。
  const entry = (role: string) =>
    page.getByTestId(`gateway-slot-${role}`).getByRole("button", { name: /配置网关|编辑/ });

  await entry("image").click();
  await expect(page.getByTestId("gateway-base-url")).toHaveAttribute(
    "placeholder",
    "https://magpie.example.com/v1",
  );
  await expect(page.getByTestId("gateway-base-url-hint")).toContainText("填到 /v1");
  await expect(page.getByRole("dialog").getByText("模型（必填）")).toBeVisible();
  await expect(page.getByTestId("gateway-model-hint")).toContainText("404");
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();

  await entry("vision").click();
  await expect(page.getByTestId("gateway-base-url")).toHaveAttribute(
    "placeholder",
    "https://magpie.example.com",
  );
  await expect(page.getByTestId("gateway-base-url-hint")).toContainText("不要带 /v1");
  // 视觉理解不需要模型名，表单里没有模型框。
  await expect(page.getByTestId("gateway-model")).toHaveCount(0);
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

test("AC-07-9 默认比例是下拉，选完立刻生效并刷新保持", async ({ page }) => {
  await openSettings(page);

  const ratio = page.getByLabel("默认比例");
  await expect(ratio).toHaveValue("4:3");
  await expect(ratio.locator("option")).toHaveCount(3);

  await Promise.all([settingsWrite(page), ratio.selectOption("1:1")]);
  await page.reload();
  await expect(page.getByLabel("默认比例")).toHaveValue("1:1");

  // 复原，避免后续用例看到被改过的默认值。
  await Promise.all([settingsWrite(page), page.getByLabel("默认比例").selectOption("4:3")]);
});

test("AC-1078-1 七块面板按固定顺序排：外观在最前，演示数据在最后", async ({ page }) => {
  await openSettings(page);

  const titles = await page.getByRole("heading", { level: 2 }).allTextContents();
  const expected = ["外观", "模型网关", "Agent 绑定", "通用规则", "功能开关", "默认参数", "演示数据"];
  const positions = expected.map((title) => titles.indexOf(title));

  expect(positions, `实际标题顺序：${titles.join(" / ")}`).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((left, right) => left - right));
});

test("AC-1078-2 十个开关（七条通用规则 + 三个功能开关）逐个切换，刷新后都是切换后的值", async ({
  page,
}) => {
  await openSettings(page);

  const names = await page
    .getByRole("switch")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label") ?? ""));
  expect(names).toHaveLength(10);
  expect(names.every((name) => name.length > 0)).toBe(true);

  for (const name of names) {
    // `exact` 不能省：「评审模式」是「默认开启评审模式」的子串，模糊匹配会撞上两个开关。
    const toggle = page.getByRole("switch", { name, exact: true });
    const before = (await toggle.getAttribute("aria-checked")) ?? "";
    const after = before === "true" ? "false" : "true";

    await Promise.all([settingsWrite(page), toggle.click()]);
    await expect(toggle, `切换「${name}」`).toHaveAttribute("aria-checked", after);

    await page.reload();
    await expect(
      page.getByRole("switch", { name, exact: true }),
      `刷新后「${name}」`,
    ).toHaveAttribute("aria-checked", after);

    // 复原，避免影响后续用例看到的默认值。
    await Promise.all([
      settingsWrite(page),
      page.getByRole("switch", { name, exact: true }).click(),
    ]);
    await expect(page.getByRole("switch", { name, exact: true })).toHaveAttribute(
      "aria-checked",
      before,
    );
  }
});

test("AC-1078-3 三套主题切换当场生效并刷新保持，朱砂时 html 上没有 data-theme", async ({ page }) => {
  await openSettings(page);

  await expect(page.getByTestId("theme-option-cinnabar")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
  const cinnabar = await readThemeTokens(page);

  await page.getByTestId("theme-option-pine").click();
  const pine = await readThemeTokens(page);
  expect(pine.accent, "换主题必须真的换强调色").not.toBe(cinnabar.accent);
  expect(pine.bg, "底色不随主题变").toBe(cinnabar.bg);
  await page.screenshot({ path: path.join(shots, "settings-theme-pine.png"), fullPage: true });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "pine");
  await expect(page.getByTestId("theme-option-pine")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("theme-option-cinnabar")).toHaveAttribute("aria-pressed", "false");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "pine");
  await expect(page.getByTestId("theme-option-pine")).toHaveAttribute("aria-pressed", "true");

  await page.getByTestId("theme-option-indigo").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "indigo");
  const indigo = await readThemeTokens(page);
  expect(indigo.accent).not.toBe(cinnabar.accent);
  expect(indigo.accent).not.toBe(pine.accent);
  expect(indigo.bg).toBe(cinnabar.bg);
  await page.screenshot({ path: path.join(shots, "settings-theme-indigo.png"), fullPage: true });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "indigo");

  // 回到默认的朱砂：属性要去掉，而不是写成 cinnabar。
  await page.getByTestId("theme-option-cinnabar").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
  await page.reload();
  await expect(page.getByTestId("theme-option-cinnabar")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
  await page.screenshot({ path: path.join(shots, "settings-theme-cinnabar.png"), fullPage: true });
});

test("AC-1078-4 三条网关通道各测一次都能通，状态与耗时留在卡片上", async ({ page, request }) => {
  const stub = await startStubGateway();
  let stopped = false;
  try {
    await putGateway(request, "image", {
      name: "e2e 桩图片网关",
      baseUrl: stub.baseUrl,
      modelId: "stub-model",
    });
    await putGateway(request, "vision", { name: "e2e 桩视觉网关", baseUrl: stub.baseUrl });
    await putGateway(request, "copy", {
      name: "e2e 桩文案网关",
      baseUrl: stub.baseUrl,
      modelId: "stub-chat",
    });

    await openSettings(page);

    for (const { role, label } of GATEWAY_ROLES) {
      const slot = page.getByTestId(`gateway-slot-${role}`);
      await slot.getByRole("button", { name: "测试连接" }).click();
      await expect(slot.getByText(/^已连接 · \d+ms$/), `${label} 通道的连接结论与耗时`).toBeVisible({
        timeout: 20_000,
      });
    }

    // 失败的结论同样要给耗时（AC-07-4 四类结论 + 耗时）：桩关掉后同一地址必然连不通。
    await stub.stop();
    stopped = true;
    const imageSlot = page.getByTestId("gateway-slot-image");
    await imageSlot.getByRole("button", { name: "测试连接" }).click();
    await expect(
      imageSlot.getByText(/^网络错误 · \d+ms$/),
      "失败结论也要带耗时",
    ).toBeVisible({ timeout: 30_000 });

    // 刷新后仍留在页面上，且仍然带耗时。
    await page.reload();
    await expect(
      page.getByTestId("gateway-slot-image").getByText(/^网络错误 · \d+ms$/),
      "失败结论的耗时刷新后仍在",
    ).toBeVisible({ timeout: 20_000 });

    // 最长的一条现成失败文案是模型类（`src/modules/gateway/adapters/http.ts` 的
    // 「网关返回 404：模型不被网关接受，请检查模型 ID 是否存在于该网关」，27 个汉字），
    // 短文案塞得下、长文案塞不下，所以要拿最长的这条去量窄屏。
    const modelStub = await startStubGateway({ modelMissing: true });
    try {
      await putGateway(request, "image", {
        name: "e2e 桩图片网关",
        baseUrl: modelStub.baseUrl,
        modelId: "stub-model",
      });
      await page.reload();
      const modelSlot = page.getByTestId("gateway-slot-image");
      await modelSlot.getByRole("button", { name: "测试连接" }).click();
      await expect(
        modelSlot.getByText(/^模型不可用 · \d+ms$/),
        "模型类失败也要给结论与耗时",
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        modelSlot.getByText(
          "最近一次测试：网关返回 404：模型不被网关接受，请检查模型 ID 是否存在于该网关",
        ),
        "长句留在卡片正文里，并且完整显示",
      ).toBeVisible();
    } finally {
      await modelStub.stop();
    }

    // 带失败结论时窄屏不能横向溢出（AC-D-4）：design.spec 按字母序先跑，跑到时还没有失败结论，
    // 所以这条只能在这里兜。此时卡片上挂的正是上面那条最长的失败文案。
    for (const width of [375, 390]) {
      await page.setViewportSize({ width, height: 812 });
      const measured = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(measured.scrollWidth, `${width} 宽下设置页不应横向溢出`).toBe(measured.clientWidth);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  } finally {
    if (!stopped) await stub.stop();
  }
});

test("MKACG-1086 AC-3 额度封顶的 429：测试连接说额度，不说地址或参数不被接受", async ({
  page,
  request,
}) => {
  const stub = await startStubGateway({ quotaReply: true });
  try {
    await putGateway(request, "image", {
      name: "e2e 封顶图片网关",
      baseUrl: stub.baseUrl,
      modelId: "stub-model",
    });
    await putGateway(request, "vision", { name: "e2e 封顶视觉网关", baseUrl: stub.baseUrl });
    await putGateway(request, "copy", {
      name: "e2e 封顶文案网关",
      baseUrl: stub.baseUrl,
      modelId: "stub-chat",
    });

    await openSettings(page);

    for (const { role, label } of GATEWAY_ROLES) {
      const slot = page.getByTestId(`gateway-slot-${role}`);
      await slot.getByRole("button", { name: "测试连接" }).click();
      await expect(
        slot.getByText(/^网络错误 · \d+ms$/),
        `${label} 通道额度失败也是网络类结论`,
      ).toBeVisible({ timeout: 20_000 });
      // 只看「最近一次测试」那一段：卡片里还有名称、地址等其他文字，不能整张卡片搜关键词。
      const detail = slot.getByText(/^最近一次测试：/);
      await expect(detail, `${label} 通道文案说明是额度`).toContainText("额度");
      await expect(detail, `${label} 通道不能把额度说成配置错误`).not.toContainText(
        "请求地址或参数不被接受",
      );
    }
  } finally {
    await stub.stop();
  }
});

test("AC-1078-5 改默认比例后，新建任务按新值预填", async ({ page, request }) => {
  await openSettings(page);
  await expect(page.getByLabel("默认比例")).toHaveValue("4:3");
  await Promise.all([settingsWrite(page), page.getByLabel("默认比例").selectOption("3:4")]);
  await page.reload();
  await expect(page.getByLabel("默认比例")).toHaveValue("3:4");

  const asset = await uploadMotif(request, `AC1078-5-${Date.now()}`);
  try {
    await page.goto("/tasks/new");
    await page.getByRole("button", { name: "生成场景" }).click();
    await pickAsset(page, "motif", asset.name);
    await page.getByTestId("wizard-next").click();

    await expect(page.getByRole("button", { name: "3:4" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "4:3" })).toHaveAttribute("aria-pressed", "false");
  } finally {
    const removed = await request.delete(`/api/assets/${asset.id}`);
    expect([200, 404], "清理素材").toContain(removed.status());
  }

  // 复原默认比例。
  await page.goto("/settings");
  await Promise.all([settingsWrite(page), page.getByLabel("默认比例").selectOption("4:3")]);
});

test("AC-1078-6 重置演示数据先弹二次确认，写清会删什么、留什么，取消后什么都不动", async ({
  page,
}) => {
  await openSettings(page);

  await page.getByTestId("demo-reset").click();
  const dialog = page.getByRole("dialog", { name: "重置演示数据？" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("会删除素材库里的全部素材、全部任务");
  await expect(dialog).toContainText("外观、模型网关、Agent 绑定、通用规则与默认参数都会保留");

  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("demo-reset-result")).toHaveCount(0);
});
