import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loginInBrowser } from "./support/auth";

/**
 * 响应式与无障碍的端到端验收（MKACG-1079 AC-1 / AC-2 / AC-3）。
 *
 * - AC-1：键盘从 `/` 走完五步流程并保存成功，全程不用鼠标。交付架构里五步分在两处：
 *   「素材与用途」「确认参数」在向导第 1–2 步（第 3 步就地执行），「校验与评审」「输出与交付」在任务详情，
 *   所以用例也分两段——第一段只用键盘把向导走到任务建成，第二段只用键盘在详情页通过并落到已完成。
 * - AC-2：五个入口页面 axe 扫描不出 critical / serious 违规。
 * - AC-3：`<720` / `≥720` / `≥1180` 三档宽度下五页都不横向溢出。
 *
 * 任务与素材都走真接口造（`POST /api/assets`、`POST /api/tasks`、`POST /api/tasks/[id]/runs`），
 * 与 `tests/e2e/task-detail.spec.ts` 同一套夹具：mock 出图是纯色，接缝两项通过、其余三项未判定，
 * 于是任务停在待校验、底部给「仍然通过」——这正是键盘用例要走的那一步。
 */

/** 1×1 的 PNG：能过魔数判定并渲染成一块颜色即可，用例不比对像素。 */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const PAGES = ["/workbench", "/library", "/tasks", "/copy", "/settings"];

/** 三档宽度：手机（<720）、平板（≥720）、桌面（≥1180）。高度取各档常见的竖屏 / 横屏。 */
const BREAKPOINTS = [
  { label: "375×812", width: 375, height: 812 },
  { label: "900×1000", width: 900, height: 1000 },
  { label: "1280×900", width: 1280, height: 900 },
];

interface TaskBody {
  id: string;
  title: string;
  status: string;
}

interface RunMeta {
  status: string;
}

/** 造一条四方连续任务：上传一张图案源图，再按用途建任务（这个用途只要图案源图一格）。 */
async function createSeamlessTask(
  request: APIRequestContext,
  suffix: string,
): Promise<{ taskId: string; title: string; assetId: string }> {
  const upload = await request.post("/api/assets", {
    multipart: {
      file: { name: `${suffix}.png`, mimeType: "image/png", buffer: PNG_1X1 },
      name: `四方连续纹样 ${suffix}`,
      kind: "motif",
    },
  });
  expect(upload.status(), "上传图案源图应成功").toBe(201);
  const uploaded = (await upload.json()) as { data: { asset: { id: string } } };

  const created = await request.post("/api/tasks", {
    data: {
      purpose: "seamless",
      assetIds: [{ role: "motif", assetId: uploaded.data.asset.id }],
      ratio: "1:1",
      material: "TPU",
      outputSize: "8K",
      unifyLight: true,
    },
  });
  expect(created.status(), "创建任务应成功").toBe(201);
  const body = (await created.json()) as { data: { task: TaskBody } };
  return { taskId: body.data.task.id, title: body.data.task.title, assetId: uploaded.data.asset.id };
}

async function taskStatus(request: APIRequestContext, taskId: string): Promise<string> {
  const response = await request.get(`/api/tasks/${taskId}`);
  expect(response.status(), "读任务详情").toBe(200);
  const body = (await response.json()) as { data: { task: TaskBody } };
  return body.data.task.status;
}

/** 开一轮执行并等它落定：执行真在 worker 里跑，只能轮询等。 */
async function runUntilSettled(request: APIRequestContext, taskId: string): Promise<void> {
  const started = await request.post(`/api/tasks/${taskId}/runs`, { data: {} });
  expect([200, 202], "发起执行").toContain(started.status());

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await request.get(`/api/tasks/${taskId}/runs`);
    expect(response.status(), "读执行历史").toBe(200);
    const body = (await response.json()) as { data: { runs: RunMeta[] } };
    const latest = body.data.runs[0];
    if (latest && (latest.status === "done" || latest.status === "failed")) {
      expect(latest.status, "执行应跑完").toBe("done");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("执行没有在 30 秒内结束");
}

/**
 * 只用 Tab 键把焦点移到目标上，找不到就报错——这一步本身就是「不用鼠标」的证据。
 * 焦点判定用 `node === document.activeElement`：不用 `:focus` 之类的伪类，避免把浏览器
 * 的 `:focus-within` 也当成命中。
 */
async function focusByTab(page: Page, target: Locator, label: string, maxTabs = 60): Promise<void> {
  for (let index = 0; index < maxTabs; index += 1) {
    const focused = await target
      .first()
      .evaluate((node) => node === document.activeElement)
      .catch(() => false);
    if (focused) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab 遍历 ${maxTabs} 次仍未把焦点移到「${label}」`);
}

/** Tab 到目标并按回车：整个用例里唯一允许的激活方式。 */
async function pressEnterOn(page: Page, target: Locator, label: string): Promise<void> {
  await focusByTab(page, target, label);
  await page.keyboard.press("Enter");
}

test.describe("响应式与无障碍", () => {
  test("AC-1 键盘走完五步流程并保存成功，全程不用鼠标", async ({ page }) => {
    const suffix = `A11Y-${Date.now()}`;
    const assetIds: string[] = [];
    const taskIds: string[] = [];

    await loginInBrowser(page);
    // 手机档：键盘路径在窄屏外壳（无侧栏、底部标签）上也要走得通。
    await page.setViewportSize({ width: 375, height: 812 });

    /** 先备好素材：贴图合成要图案源图 + 场景底图各一格，之后整个用例不再碰鼠标。 */
    async function upload(kind: "motif" | "scene", name: string): Promise<void> {
      const response = await page.request.post("/api/assets", {
        multipart: {
          file: { name: `${suffix}-${kind}.png`, mimeType: "image/png", buffer: PNG_1X1 },
          name,
          kind,
        },
      });
      expect(response.status(), `上传${name}应成功`).toBe(201);
      const body = (await response.json()) as { data: { asset: { id: string } } };
      assetIds.push(body.data.asset.id);
    }

    try {
      await upload("motif", `图案源图 ${suffix}`);
      await upload("scene", `场景底图 ${suffix}`);

      // 起点就是 `/`：外壳把它送到工作台，之后每一步都只用 Tab 与回车。
      await page.goto("/");
      await expect(page).toHaveURL("/workbench");

      // 第一段：向导的第 1、2 步。顶栏主操作 → 用途与素材 → 参数 → 保存。
      await pressEnterOn(page, page.getByTestId("topbar-main-action"), "顶栏主操作（新建任务）");
      await expect(page).toHaveURL("/tasks/new");

      const purposeCard = page.getByTestId("purpose-options").getByRole("button", {
        name: "贴图合成",
      });
      await pressEnterOn(page, purposeCard, "用途：贴图合成");
      await expect(purposeCard).toHaveAttribute("aria-pressed", "true");

      // 槽位卡 → 选择弹窗 → 勾素材 → 确定，全程只用 Tab 与回车。
      for (const [label, name] of [
        ["图案源图", `图案源图 ${suffix}`],
        ["场景底图", `场景底图 ${suffix}`],
      ] as const) {
        await pressEnterOn(
          page,
          page.getByRole("button", { name: `选择${label}`, exact: true }),
          `选择${label}`,
        );
        const dialog = page.getByRole("dialog", { name: `选择${label}` });
        await expect(dialog).toBeVisible();
        await pressEnterOn(page, dialog.getByRole("button", { name, exact: true }), name);
        await expect(dialog.getByRole("button", { name, exact: true })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await pressEnterOn(
          page,
          dialog.getByRole("button", { name: "确定", exact: true }),
          "确定",
        );
        await expect(dialog).toHaveCount(0);
      }

      await pressEnterOn(page, page.getByTestId("wizard-next"), "下一步");
      await expect(page.getByText("任务摘要")).toBeVisible();

      await pressEnterOn(page, page.getByTestId("wizard-submit"), "开始执行（保存任务）");
      await expect(page).toHaveURL(/\/tasks\/new\?task=/);
      const created = page.getByTestId("task-created");
      await expect(created).toBeVisible();
      // 第 3 步的执行节点挂在摘要下方，建完就发起执行，占位文案不该再出现。
      await expect(page.getByText("任务已创建，执行还没开始。")).toHaveCount(0);
      const wizardTaskId = new URL(page.url()).searchParams.get("task");
      expect(wizardTaskId, "保存成功后地址里应带上任务 id").toBeTruthy();
      taskIds.push(wizardTaskId!);

      // 第二段：详情页的第 3–5 步。执行跑完 → 校验与评审 → 通过并落到输出与交付。
      const seeded = await createSeamlessTask(page.request, `${suffix}-detail`);
      assetIds.push(seeded.assetId);
      taskIds.push(seeded.taskId);
      await runUntilSettled(page.request, seeded.taskId);
      expect(await taskStatus(page.request, seeded.taskId), "自检未全通过时停在待校验").toBe(
        "review",
      );

      await page.goto(`/tasks/${seeded.taskId}`);
      await expect(page.getByTestId("task-title")).toHaveText(seeded.title);
      // 执行结果、校验与评审、输出与交付三块都在同一页，键盘可达。
      await expect(page.getByTestId("artifact-frame")).toBeVisible();
      await expect(page.getByTestId("seam-note")).toBeVisible();
      await expect(page.getByTestId("copy-panel")).toBeVisible();

      await pressEnterOn(
        page,
        page.getByTestId("detail-action-manual-approve"),
        "仍然通过（保存）",
      );
      await expect(page.getByTestId("toast")).toContainText("已仍然通过");
      await expect(async () => {
        expect(await taskStatus(page.request, seeded.taskId)).toBe("done");
      }).toPass({ timeout: 15_000 });

      // 通过之后动作换成「删除」一项，成品图与输出区都还在。
      await expect(page.getByTestId("detail-action-manual-approve")).toHaveCount(0);
      await expect(page.getByTestId("detail-action-delete")).toBeVisible();
      await expect(page.getByTestId("artifact-frame").locator("img")).toBeVisible();
    } finally {
      for (const taskId of taskIds) {
        await page.request.delete(`/api/tasks/${taskId}`).catch(() => undefined);
      }
      for (const assetId of assetIds) {
        await page.request.delete(`/api/assets/${assetId}`).catch(() => undefined);
      }
    }
  });

  test("AC-2 五个入口页面 axe 扫描无 critical / serious 违规", async ({ page }) => {
    await loginInBrowser(page);

    for (const href of PAGES) {
      await page.goto(href);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      const result = await new AxeBuilder({ page }).analyze();
      const blocking = result.violations
        .filter((violation) => violation.impact === "critical" || violation.impact === "serious")
        .map((violation) => {
          // 带上命中的选择器，红的时候直接能定位到元素，不用再跑一遍扫描。
          const nodes = violation.nodes.slice(0, 3).map((node) => node.target.join(" "));
          return `${violation.id}（${violation.impact}）: ${violation.help} → ${nodes.join(" | ")}`;
        });

      expect(blocking, `${href} 不应有 critical / serious 违规`).toEqual([]);
    }
  });

  test("弹窗焦点：打开落主按钮，Escape 关闭后回到触发元素", async ({ page }) => {
    await loginInBrowser(page);
    await page.goto("/settings");

    const trigger = page.getByTestId("demo-reset");
    await trigger.focus();
    await page.keyboard.press("Enter");

    const dialog = page.getByTestId("dialog");
    await expect(dialog).toBeVisible();
    // §9.3：打开时焦点落第一个主按钮（这里是「确认重置」，带 data-dialog-primary）。
    await expect(page.getByTestId("demo-reset-confirm")).toBeFocused();
    // 标题就是 aria-labelledby 的目标，读屏念得出弹窗叫什么。
    const labelledBy = await dialog.getAttribute("aria-labelledby");
    expect(labelledBy, "弹窗应通过 aria-labelledby 指向标题").toBeTruthy();
    await expect(page.locator(`#${labelledBy}`)).toHaveText("重置演示数据？");

    // Tab 在面板里循环：主按钮是最后一个可聚焦项，再 Tab 应回到「取消」而不是跑到页面外。
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByTestId("demo-reset-confirm")).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // 关闭后焦点回到打开它的那个按钮，不是回到页面顶部。
    await expect(page.getByTestId("demo-reset")).toBeFocused();
  });

  test("AC-3 三档宽度下五个页面都不横向溢出", async ({ page }) => {
    await loginInBrowser(page);

    for (const breakpoint of BREAKPOINTS) {
      await page.setViewportSize({ width: breakpoint.width, height: breakpoint.height });

      for (const href of PAGES) {
        await page.goto(href);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

        const measured = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(
          measured.scrollWidth,
          `${href} 在 ${breakpoint.label} 下不应横向溢出`,
        ).toBe(measured.clientWidth);
      }
    }
  });
});
