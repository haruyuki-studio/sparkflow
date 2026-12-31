import { expect, test, type Page } from "@playwright/test";
import { loginInBrowser } from "./support/auth";
import {
  choosePurpose,
  createTask,
  dropTasks,
  pickAsset,
  startRun,
  waitSettled,
} from "./support/acceptance";

/**
 * 缩略图请求必须带上 `?w=`（MKACG-1114 AC-2）。
 *
 * 页面上的缩略图以前直接拿原图地址当 background-image，工作台一屏要下 125MB；
 * 这里锁住 /workbench、/tasks、/copy、任务详情与向导第 1/2 步：
 * 页面上所有 `/api/files/` 图片地址都带 `w=`，浏览器实际发出的图片请求也没有不带参数的。
 */

const SUFFIX = `缩略图宽度-${Date.now()}`;

interface FileUrl {
  raw: string;
  pathname: string;
  width: string | null;
}

/** 页面上按 DOM 实际渲染的 `/api/files/` 地址（background-image 与 img src 都算）。 */
async function renderedFileUrls(page: Page): Promise<FileUrl[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("[style]"))) {
      const style = element.getAttribute("style") ?? "";
      for (const match of style.matchAll(/\/api\/files\/[^"')\s]+/g)) found.push(match[0]);
    }
    for (const image of Array.from(document.querySelectorAll("img"))) {
      const src = image.getAttribute("src") ?? "";
      if (src.includes("/api/files/")) found.push(src);
    }
    return Array.from(new Set(found)).map((raw) => {
      const url = new URL(raw, window.location.origin);
      return { raw, pathname: url.pathname, width: url.searchParams.get("w") };
    });
  });
}

/** 浏览器真正发出的图片请求；调用方在页面加载完成后取走当前这一轮的记录。 */
function trackFileRequests(page: Page): { peek: () => string[]; take: () => string[] } {
  const urls: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/files/")) urls.push(request.url());
  });
  return {
    peek: () => [...urls],
    take: () => {
      const current = [...urls];
      urls.length = 0;
      return current;
    },
  };
}

function expectAllHaveWidth(urls: readonly FileUrl[], context: string): void {
  expect(urls.length, `${context}：页面上应有 /api/files/ 图片地址`).toBeGreaterThan(0);
  for (const item of urls) {
    expect(item.width, `${context}：${item.raw} 应带 ?w=`).toBeTruthy();
  }
}

function expectRequestsQualified(urls: readonly string[], context: string): void {
  for (const raw of urls) {
    const url = new URL(raw);
    expect(url.searchParams.has("w"), `${context}：${raw} 应带 ?w=`).toBe(true);
  }
}

async function gotoView(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: "networkidle" });
}

test("AC-2 工作台、列表、文案、详情与向导的缩略图请求全部带 w= 参数", async ({ page }) => {
  await loginInBrowser(page);
  // 同一张图会在多个页面出现，关掉浏览器缓存才能把每次页面加载的图片请求都观察完整。
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });

  const tracker = trackFileRequests(page);
  const { task, assets } = await createTask(page.request, {
    purpose: "compose",
    suffix: SUFFIX,
    outputSize: "2K",
    ratio: "4:3",
  });
  expect(task.title, "任务标题应能定位这一条").toContain(SUFFIX);

  try {
    // 造一条已完成任务：工作台的「最近成品」与文案页都需要有成品图 + 文案记录。
    await startRun(page.request, task.id);
    await waitSettled(page.request, task.id);
    const approved = await page.request.post(`/api/tasks/${task.id}/approve`, { data: {} });
    expect(approved.status(), "仍然通过").toBe(200);
    const detail = (await (
      await page.request.get(`/api/tasks/${task.id}`)
    ).json()) as { data: { task: { title: string } } };
    const title = detail.data.task.title;

    await gotoView(page, "/workbench");
    const workbenchUrls = await renderedFileUrls(page);
    expectAllHaveWidth(workbenchUrls, "/workbench");
    expect(
      workbenchUrls.some(
        (item) => item.pathname.startsWith("/api/files/artifacts/") && item.width === "400",
      ),
      "/workbench 的最近成品缩略图应带 ?w=400",
    ).toBe(true);
    expectRequestsQualified(tracker.take(), "/workbench");

    await gotoView(page, "/tasks");
    const taskUrls = await renderedFileUrls(page);
    expectAllHaveWidth(taskUrls, "/tasks");
    expect(
      taskUrls.some(
        (item) => item.pathname.startsWith("/api/files/assets/") && item.width === "400",
      ),
      "/tasks 的任务卡缩略图应带 ?w=400",
    ).toBe(true);
    expectRequestsQualified(tracker.take(), "/tasks");

    await gotoView(page, "/copy");
    await expect(page.getByTestId("copy-entry").filter({ hasText: title })).toHaveCount(1);
    const copyUrls = await renderedFileUrls(page);
    expectAllHaveWidth(copyUrls, "/copy");
    expect(
      copyUrls.some(
        (item) => item.pathname.startsWith("/api/files/assets/") && item.width === "400",
      ),
      "/copy 的缩略图应带 ?w=400",
    ).toBe(true);
    expectRequestsQualified(tracker.take(), "/copy");

    await gotoView(page, `/tasks/${task.id}`);
    await expect(page.getByTestId("source-panel")).toBeVisible();
    const detailUrls = await renderedFileUrls(page);
    expectAllHaveWidth(detailUrls, "任务详情");
    expect(
      detailUrls.some(
        (item) => item.pathname.startsWith("/api/files/assets/") && item.width === "400",
      ),
      "任务详情的素材来源缩略图应带 ?w=400",
    ).toBe(true);
    expect(
      detailUrls.some(
        (item) => item.pathname.startsWith("/api/files/artifacts/") && item.width === "960",
      ),
      "任务详情的成品预览应保持 ?w=960",
    ).toBe(true);
    expectRequestsQualified(tracker.take(), "任务详情");

    await gotoView(page, "/tasks/new");
    const [motif, scene] = assets;
    await choosePurpose(page, "贴图合成");
    await pickAsset(page, "motif", motif!.name);
    await pickAsset(page, "scene", scene!.name);
    await expect(page.getByTestId("wizard-next")).toBeEnabled();
    await expect.poll(() => tracker.peek().length).toBeGreaterThan(0);
    const wizardStep1 = await renderedFileUrls(page);
    expectAllHaveWidth(wizardStep1, "向导第 1 步");
    expectRequestsQualified(tracker.take(), "向导第 1 步");

    await page.getByTestId("wizard-next").click();
    await expect(page.getByTestId("wizard-submit")).toBeVisible();
    // 第 2 步摘要沿用同一批图片地址（浏览器可能直接命中内存缓存，不一定再发请求），
    // 这里只校验 DOM 上的地址；前面各页与第 1 步已经验证过真实网络请求。
    await page.waitForLoadState("networkidle");
    const wizardStep2 = await renderedFileUrls(page);
    expectAllHaveWidth(wizardStep2, "向导第 2 步");
    expect(
      wizardStep2.some((item) => item.width === "400"),
      "向导第 2 步的摘要缩略图应带 ?w=400",
    ).toBe(true);
    expectRequestsQualified(tracker.take(), "向导第 2 步");
  } finally {
    await dropTasks(page.request, SUFFIX, assets);
  }
});
