import path from "node:path";
import { expect, test } from "@playwright/test";
import { loginInBrowser } from "./support/auth";

/**
 * 应用外壳与五入口导航（MKACG-1068 AC-1、AC-3、AC-4）。
 *
 * 本文件锁三件事：
 * 1. 断点排版：<720px 无侧栏 + 五个底部标签；≥720px 侧栏 232px、顶栏 64px；
 *    ≥1180px 页面内边距 34 / 48。截图落在 `test-results/shots/` 作为验收证据。
 * 2. 五个入口的键盘顺序与当前项 `aria-current="page"`。
 * 3. 移动端触控目标：每个标签至少 60px 高、44px 宽。
 *
 * 单测只锁登记表与 DOM 结构（`src/components/shell/*.test.*`）；这里的数字来自真实布局。
 */
const ENTRIES = [
  { testId: "nav-workbench", label: "工作台", href: "/workbench" },
  { testId: "nav-library", label: "素材库", href: "/library" },
  { testId: "nav-tasks", label: "任务", href: "/tasks" },
  { testId: "nav-copy", label: "文案", href: "/copy" },
  { testId: "nav-settings", label: "设置", href: "/settings" },
];

const SIDEBAR = 'aside[aria-label="应用侧栏"]';
const shots = path.join("test-results", "shots");

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("AC-3 根路径跳到工作台，五个入口按 Tab 依次可达且当前项唯一", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page).toHaveURL("/workbench");

  // 侧栏与底部标签栏都渲染了五项，顺序一致。
  for (const entry of ENTRIES) {
    await expect(page.getByTestId(entry.testId)).toBeVisible();
    await expect(page.getByTestId(`mobile-nav-${entry.href.slice(1)}`)).toHaveCount(1);
  }

  // 键盘顺序：第一站是「跳到主要内容」（MKACG-1079 加在最前），之后才是五个导航项。
  const reached: (string | null)[] = [];
  for (let i = 0; i < ENTRIES.length + 1; i += 1) {
    await page.keyboard.press("Tab");
    reached.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null));
  }
  expect(reached).toEqual(["skip-link", ...ENTRIES.map((entry) => entry.testId)]);

  // 当前项唯一：只有工作台带 aria-current="page"。
  const current = page.locator('a[aria-current="page"]');
  await expect(current).toHaveCount(2); // 侧栏一项 + 底部标签一项（同一入口的两处渲染）
  await expect(page.getByTestId("nav-workbench")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("mobile-nav-workbench")).toHaveAttribute("aria-current", "page");

  // 换入口后高亮跟着走，页面标题换成新入口的。
  await page.goto("/tasks");
  await expect(page.getByTestId("nav-tasks")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("nav-workbench")).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 1, name: "任务" })).toBeVisible();
});

test("AC-1 390px：没有侧栏，五个底部标签可点，触控目标不小于 44×60", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/workbench");

  await expect(page.locator(SIDEBAR)).toBeHidden();
  const bar = page.getByTestId("mobile-tab-bar");
  await expect(bar).toBeVisible();

  const tabs = bar.locator("a");
  await expect(tabs).toHaveCount(5);

  for (let i = 0; i < 5; i += 1) {
    const box = await tabs.nth(i).boundingBox();
    expect(box, `第 ${i + 1} 个标签没有尺寸`).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(60);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }

  await page.screenshot({ path: path.join(shots, "nav-390.png"), fullPage: true });
});

test("AC-1 ≥720px：侧栏 232px、顶栏 64px", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/workbench");

  const sidebar = page.locator(SIDEBAR);
  await expect(sidebar).toBeVisible();
  expect((await sidebar.boundingBox())!.width).toBe(232);
  await expect(page.getByTestId("mobile-tab-bar")).toBeHidden();

  const topbar = page.getByTestId("topbar");
  expect((await topbar.boundingBox())!.height).toBe(64);
  // 顶栏主操作「新建任务」在这一宽度带文案。
  await expect(page.getByRole("link", { name: "新建任务" })).toBeVisible();

  await page.screenshot({ path: path.join(shots, "nav-800.png"), fullPage: true });
});

test("AC-1 ≥1180px：页面内边距 34 / 48", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workbench");

  const padding = await page.locator("main").evaluate((element) => {
    const style = getComputedStyle(element);
    return { top: style.paddingTop, left: style.paddingLeft };
  });
  expect(padding).toEqual({ top: "34px", left: "48px" });

  await page.screenshot({ path: path.join(shots, "nav-1440.png"), fullPage: true });
});

test("AC-3 五个入口都能直接打开，占位页有各自的一级标题", async ({ page }) => {
  const headings: Record<string, string> = {
    "/workbench": "今天要处理哪张图？",
    "/library": "素材库",
    "/tasks": "任务",
    "/copy": "文案",
  };

  for (const [href, heading] of Object.entries(headings)) {
    await page.goto(href);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }

  // 设置页沿用已有页面，本节点只把它加进导航，不重写它。
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "新建任务" })).toHaveCount(0);
});
