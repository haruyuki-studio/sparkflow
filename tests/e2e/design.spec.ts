import { expect, test, type Page } from "@playwright/test";
import { loginInBrowser } from "./support/auth";

/**
 * 设计系统落地的端到端验收（AC-D-4 / AC-D-5 / AC-D-7）。
 *
 * - AC-D-4：375×812 下五入口页面都不横向溢出。
 * - AC-D-5：键盘 Tab 遍历五入口页面，焦点环可见、不落在 body 上（没有焦点丢失）。
 * - AC-D-7：hover 与 focus-visible 真实生效；禁用控件不响应点击且有说明；弹窗宽度由调用方选档。
 *
 * 设计变量本身的一致性、对比度与「不使用默认色阶」在单测 `src/components/ui/design-tokens.test.ts`
 * 里检查（AC-D-1 / AC-D-2 / AC-D-6），这里只测浏览器里看得见的行为。
 *
 * MKACG-1068 把旧资源库 / 资源夹页面换成了五入口外壳，本文件覆盖的页面随之改为
 * `/workbench`、`/library`、`/tasks`、`/copy`、`/settings`；资源夹相关的页面与弹窗断言随页面一起消失。
 * 导航结构本身（入口顺序、`aria-current`、断点几何）由 `tests/e2e/nav.spec.ts` 负责。
 */

const VIEWPORT = { width: 375, height: 812 };
const PAGES = ["/workbench", "/library", "/tasks", "/copy", "/settings"];

async function loginAt(page: Page, width = VIEWPORT.width, height = VIEWPORT.height): Promise<void> {
  await loginInBrowser(page);
  await page.setViewportSize({ width, height });
}

/** 页面根元素的内容宽度与可视宽度；两者相等表示没有横向溢出。 */
async function widths(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
}

test("AC-D-4 375×812 下五入口页面都不横向溢出", async ({ page }) => {
  await loginAt(page);

  for (const href of PAGES) {
    await page.goto(href);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const measured = await widths(page);
    expect(measured.scrollWidth, `${href} 在 375×812 下不应横向溢出`).toBe(measured.clientWidth);
  }
});

interface FocusSnapshot {
  tag: string;
  testId: string | null;
  outlineStyle: string;
  outlineWidth: number;
  outlineColor: string;
  visible: boolean;
  /** `next dev` 注入的调试门户也是可聚焦的，它不属于产品界面，遍历时跳过。 */
  inDevOverlay: boolean;
}

/** 当前焦点元素的样子：标签、说明、焦点环三要素。 */
async function focusSnapshot(page: Page): Promise<FocusSnapshot | null> {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return null;
    const style = getComputedStyle(active);
    const rect = active.getBoundingClientRect();
    return {
      tag: active.tagName.toLowerCase(),
      testId: active.getAttribute("data-testid"),
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth),
      outlineColor: style.outlineColor,
      visible: rect.width > 0 && rect.height > 0,
      inDevOverlay: Boolean(active.closest("nextjs-portal")),
    };
  });
}

test("AC-D-5 键盘 Tab 遍历五入口页面：焦点环可见，焦点不丢失", async ({ page }) => {
  await loginAt(page);

  // 窄屏没有侧栏：顶栏主操作 + 顶栏登出 + 底部五个标签，走 6 步足以覆盖到不同区域。
  const tabStops = 6;
  for (const href of PAGES) {
    await page.goto(href);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    let checked = 0;
    let presses = 0;
    while (checked < tabStops && presses < tabStops * 3) {
      await page.keyboard.press("Tab");
      presses += 1;
      // 焦点环颜色也是 150ms 过渡的目标：等过渡结束再取色，否则读到的是过渡起点（文字色）。
      await page.waitForTimeout(200);
      const snapshot = await focusSnapshot(page);
      if (snapshot?.inDevOverlay) continue;

      // 焦点落在 body 上就是「焦点丢失」：键盘用户不知道自己在哪里。
      expect(snapshot?.tag, `${href} 第 ${checked + 1} 个焦点不应落在 body 上`).not.toBe("body");
      expect(snapshot?.visible, `${href} 第 ${checked + 1} 个焦点元素应该可见`).toBe(true);
      // 2px 实线焦点环，颜色来自 --focus（#1a5fff）。
      expect(snapshot?.outlineStyle, `${href} 第 ${checked + 1} 个焦点环样式`).toBe("solid");
      expect(
        snapshot?.outlineWidth ?? 0,
        `${href} 第 ${checked + 1} 个焦点环宽度`,
      ).toBeGreaterThanOrEqual(2);
      expect(snapshot?.outlineColor, `${href} 第 ${checked + 1} 个焦点环颜色`).toBe(
        "rgb(26, 95, 255)",
      );
      checked += 1;
    }

    expect(checked, `${href} 至少要走满 ${tabStops} 个焦点`).toBe(tabStops);
  }
});

/** 一直 Tab 到焦点落在指定 `data-testid` 的元素上，模拟真实键盘用户走到目标控件。 */
async function tabUntilTestId(page: Page, testId: string, maxTabs = 15): Promise<void> {
  for (let index = 0; index < maxTabs; index += 1) {
    await page.keyboard.press("Tab");
    const reached = await page.evaluate(
      (target) => (document.activeElement as HTMLElement | null)?.dataset.testid === target,
      testId,
    );
    if (reached) return;
  }
  throw new Error(`Tab 走了 ${maxTabs} 步仍未到达 ${testId}`);
}

/** 元素的计算样式快照，用于判断 hover 是否真的改变了外观。 */
async function visualState(page: Page, selector: string) {
  return page.locator(selector).evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      background: style.backgroundColor,
      border: `${style.borderTopColor} ${style.borderTopWidth}`,
      outline: `${style.outlineStyle} ${style.outlineWidth}`,
    };
  });
}

async function hoverChanges(page: Page, selector: string): Promise<void> {
  const locator = page.locator(selector).first();
  await expect(locator).toBeVisible();
  const before = await visualState(page, selector);
  await locator.hover();
  // 过渡时长 150ms：等过渡走完再取色，避免读到中间值。
  await page.waitForTimeout(250);
  const after = await visualState(page, selector);
  expect(`${after.background}/${after.border}`, `${selector} 悬停后应该改变底色或边框`).not.toBe(
    `${before.background}/${before.border}`,
  );
  // 鼠标移开，避免影响后续断言。
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
}

test("AC-D-7 主要可点元素有 hover 与 focus-visible，禁用控件不响应点击且有说明", async ({
  page,
}) => {
  await loginAt(page, 1280, 900);

  // hover：侧栏导航项在悬停时改变底色。
  await page.goto("/workbench");
  await hoverChanges(page, '[data-testid="nav-library"]');

  // focus-visible：真的用键盘走到顶栏主操作上（不是 `focus()` 直接塞进去），
  // 顺带验证「键盘用户能走到这个按钮」。
  await page.goto("/workbench");
  await tabUntilTestId(page, "topbar-main-action");
  await page.waitForTimeout(200);
  const focused = await focusSnapshot(page);
  expect(focused?.tag).toBe("a");
  expect(focused?.outlineStyle).toBe("solid");
  expect(focused?.outlineWidth ?? 0).toBeGreaterThanOrEqual(2);

  // 禁用态：原先靠功能开关里的「本版本未实现」项验证，那套开关随 MKACG-1067 的数据模型
  // 重建（`feature_flag` 换成通用 `setting`）删除，当前界面没有常驻禁用的控件。
  // 禁用态覆盖转由 MKACG-1078 重建设置页时补回，这里不再留一条空断言。
});

test("AC-D-7 弹窗宽度由调用方选档，不被基类覆盖", async ({ page }) => {
  // 回归护栏：曾经把 `max-w-lg` 写在弹窗基类里，调用方再追加 `max-w-2xl` 不生效
  // （同一组 max-width 工具类谁生效取决于生成样式表的先后）。
  await loginAt(page, 1280, 900);

  await page.goto("/settings");
  // 三个网关位置各有一个配置入口，取第一个即可。
  await page.getByRole("button", { name: "配置网关" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const gatewayDialog = await page.getByRole("dialog").boundingBox();
  // max-w-xl = 36rem = 576px
  expect(Math.round(gatewayDialog?.width ?? 0), "网关弹窗宽度").toBe(576);
});

test("AC-3 站点图标可访问：/icon.svg 返回 200，页面带 icon 链接", async ({ page, request }) => {
  // 图标是公开资源：没登录也要拿得到，否则登录页与浏览器标签会 404。
  const response = await request.get("/icon.svg");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/svg+xml");
  const svg = await response.text();
  expect(svg).toContain("<svg");
  expect(svg.toLowerCase()).toContain("#d63a2c");

  // 页面 head 里的 icon 链接让浏览器直接请求 /icon.svg，不再回退到 /favicon.ico。
  await loginAt(page, 1280, 900);
  await page.goto("/workbench");
  await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute("href", /icon\.svg/);
});
