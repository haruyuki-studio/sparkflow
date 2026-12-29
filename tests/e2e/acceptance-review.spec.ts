import { expect, test, type Page } from "@playwright/test";
import { loginInBrowser } from "./support/auth";
import {
  createTask,
  dropTasks,
  startRun,
  watchRun,
  type UploadedAsset,
} from "./support/acceptance";
import { clearVisionGateway, passAll, reviewsOnce, startStubVision } from "./support/stub-vision";

/**
 * 需求验收矩阵 §3.1 的 C15（评审模式开关）。
 *
 * 评审模式在设置页（`reviewMode`，默认开）。开着时自检之后会再调一次视觉理解拿评审意见，
 * 关掉时 `judgeReviewsOf` 直接返回、一次也不调（`src/modules/validation/service.ts`），
 * 所以「关掉」这件事既能从界面上看（没有意见条目），也能从桩服务的调用次数上看。
 */

/** 设置页的开关点一下就落库（`PATCH /api/settings`），点完等这次写入回来再断言。 */
async function setReviewMode(page: Page, on: boolean): Promise<void> {
  await page.goto("/settings");
  const toggle = page.getByRole("switch", { name: "默认开启评审模式", exact: true });
  await expect(toggle).toBeVisible();

  if ((await toggle.getAttribute("aria-checked")) !== String(on)) {
    const saved = page.waitForResponse(
      (response) =>
        response.url().includes("/api/settings") && response.request().method() === "PATCH",
    );
    await toggle.click();
    await saved;
  }

  await expect(toggle).toHaveAttribute("aria-checked", String(on));
}

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("C15 评审模式开着时意见带严重度与方向，关掉后不再出现评审意见，五项自检照常", async ({
  page,
}) => {
  const suffix = `C15-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];
  const stub = await startStubVision([passAll, reviewsOnce, passAll]);

  try {
    const configured = await page.request.put("/api/gateways/vision", {
      data: { name: "e2e 视觉理解", baseUrl: stub.baseUrl, apiKey: "stub-key" },
    });
    expect(configured.status(), "配置视觉网关").toBe(200);

    // 开着：一轮执行里自检之后再来一次评审。
    await setReviewMode(page, true);
    const callsBeforeOn = stub.calls.length;
    const on = await createTask(page.request, { purpose: "seamless", suffix });
    uploaded.push(...on.assets);
    await startRun(page.request, on.task.id);
    const { run } = await watchRun(page.request, on.task.id);
    expect(run.status).toBe("done");
    const callsOn = stub.calls.length - callsBeforeOn;
    expect(callsOn, "开着评审模式时应当调过视觉理解").toBeGreaterThan(0);

    await page.goto(`/tasks/${on.task.id}`);
    await expect(page.getByTestId("checks-panel")).toBeVisible();
    await expect(page.getByTestId("check-list").locator("li")).toHaveCount(5);

    const items = page.getByTestId("review-list").locator("li");
    await expect(items).toHaveCount(2);
    // 每条意见三件套：严重度、建议方向、正文。
    await expect(items.nth(0)).toContainText("高");
    await expect(items.nth(0)).toContainText("肌理轻重");
    await expect(items.nth(0)).toContainText("右上角肌理被抹平，平铺后能看出重复");
    await expect(items.nth(1)).toContainText("建议");
    await expect(items.nth(1)).toContainText("图案大小");
    await expect(items.nth(1)).toContainText("花纹缩小一号更耐看");

    // 关掉：自检照旧，评审那一次调用不再发生。
    await setReviewMode(page, false);
    const callsBeforeOff = stub.calls.length;
    const off = await createTask(page.request, { purpose: "seamless", suffix });
    uploaded.push(...off.assets);
    await startRun(page.request, off.task.id);
    const { run: offRun } = await watchRun(page.request, off.task.id);
    expect(offRun.status).toBe("done");

    const callsOff = stub.calls.length - callsBeforeOff;
    expect(callsOff, "关掉评审模式后少一次视觉理解调用").toBe(callsOn - 1);

    await page.goto(`/tasks/${off.task.id}`);
    await expect(page.getByTestId("checks-panel")).toBeVisible();
    await expect(page.getByTestId("check-list").locator("li")).toHaveCount(5);
    await expect(page.getByTestId("review-list")).toHaveCount(0);
    await expect(page.getByText("还没有评审意见。")).toBeVisible();
  } finally {
    await setReviewMode(page, true);
    await clearVisionGateway(page.request);
    await stub.close();
    await dropTasks(page.request, suffix, uploaded);
  }
});
