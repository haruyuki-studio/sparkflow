import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { loginInBrowser } from "./support/auth";
import {
  STAGE_PLANS,
  createTask,
  dropTasks,
  startRun,
  watchRun,
  type UploadedAsset,
} from "./support/acceptance";

/**
 * 需求验收矩阵 §3.1 的 C25 / C26 / C27（白底处理 / 四方连续 / 生成场景三条链路）。
 *
 * 三个用途的差别在中间两段：白底要抹印花留肌理、四方连续要接缝自检、生成场景要统一光影。
 * 用例逐用途断言段名与顺序（`PURPOSE_STAGE_KEYS`），再断言各自那条链路的用户可见产物。
 */

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("C25 白底处理走完四段，成品图落盘并带五项自检", async ({ page }) => {
  const suffix = `C25-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { task, assets } = await createTask(page.request, { purpose: "white", suffix });
    uploaded.push(...assets);
    await startRun(page.request, task.id);
    const { run } = await watchRun(page.request, task.id);

    expect(run.status).toBe("done");
    expect(run.stages.map((stage) => stage.name)).toEqual([...STAGE_PLANS.white]);
    expect(run.stages.map((stage) => stage.key)).toEqual(["read", "weave", "fiber", "emit"]);

    const artifact = run.artifact;
    expect(artifact, "白底处理应当产出成品图").not.toBeNull();
    const response = await page.request.get(artifact!.url);
    expect(response.status(), "成品图应当能取到").toBe(200);
    expect(response.headers()["content-type"]).toContain("image/");
    const metadata = await sharp(await response.body()).metadata();
    expect(metadata.width).toBe(artifact!.width);
    expect(metadata.height).toBe(artifact!.height);

    // 五项自检照常出现在详情里。
    await page.goto(`/tasks/${task.id}`);
    const checks = page.getByTestId("checks-panel");
    await expect(checks).toBeVisible();
    await expect(page.getByTestId("check-list").locator("li")).toHaveCount(5);
    await expect(checks).toContainText(/通过\s*\d+\s*\/\s*5/);
    await expect(page.getByTestId("artifact-panel")).toBeVisible();
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C26 四方连续走完四段，成品预览可在单张与 3×3 平铺之间切换", async ({ page }) => {
  const suffix = `C26-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { task, assets } = await createTask(page.request, {
      purpose: "seamless",
      suffix,
      outputSize: "2K",
      ratio: "1:1",
    });
    uploaded.push(...assets);
    await startRun(page.request, task.id);
    const { run } = await watchRun(page.request, task.id);

    expect(run.status).toBe("done");
    expect(run.stages.map((stage) => stage.name)).toEqual([...STAGE_PLANS.seamless]);
    expect(run.stages.map((stage) => stage.key)).toEqual(["read", "tile", "seamcheck", "emit"]);
    expect(run.artifact, "四方连续应当产出成品图").not.toBeNull();

    await page.goto(`/tasks/${task.id}`);
    const panel = page.getByTestId("artifact-panel");
    await expect(panel).toBeVisible();

    // 默认单张。
    const single = page.getByRole("button", { name: "单张", exact: true });
    const tiled = page.getByRole("button", { name: "3×3 平铺", exact: true });
    await expect(single).toHaveAttribute("aria-pressed", "true");
    await expect(tiled).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("img", { name: "成品图" })).toBeVisible();

    // 切到平铺：预览换成三乘三平铺，单张让位。
    await tiled.click();
    await expect(tiled).toHaveAttribute("aria-pressed", "true");
    await expect(single).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("img", { name: "成品图三乘三平铺预览" })).toBeVisible();
    await expect(page.getByRole("img", { name: "成品图", exact: true })).toHaveCount(0);

    // 切回单张。
    await single.click();
    await expect(single).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("img", { name: "成品图", exact: true })).toBeVisible();
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C27 生成场景走完四段，场景风格进参数与出图提示词，任务进待校验", async ({ page }) => {
  const suffix = `C27-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const first = await createTask(page.request, {
      purpose: "scene",
      suffix,
      sceneStyle: "奶油原木",
    });
    uploaded.push(...first.assets);
    await startRun(page.request, first.task.id);
    const { run } = await watchRun(page.request, first.task.id);

    expect(run.status).toBe("done");
    expect(run.stages.map((stage) => stage.name)).toEqual([...STAGE_PLANS.scene]);
    expect(run.stages.map((stage) => stage.key)).toEqual(["read", "scene", "enlight", "emit"]);
    const artifact = run.artifact;
    expect(artifact, "生成场景应当产出成品图").not.toBeNull();

    // 场景风格进了参数：详情回读一致。
    await page.goto(`/tasks/${first.task.id}`);
    await expect(page.getByTestId("param-panel")).toBeVisible();
    await expect(page.getByTestId("param-panel")).toContainText("奶油原木");

    // 任务进待校验。
    const settled = await page.request.get(`/api/tasks/${first.task.id}`);
    const body = (await settled.json()) as { data: { task: { status: string; statusLabel: string } } };
    expect(body.data.task.status).toBe("review");
    expect(body.data.task.statusLabel).toBe("待校验");

    // 场景风格进了出图提示词：同一组素材、只换风格，mock 出图颜色必须不同
    // （`mockColorOf` 由提示词取色，提示词里带风格名）。
    const second = await createTask(page.request, {
      purpose: "scene",
      suffix,
      sceneStyle: "复古法式",
      assets: first.assets,
    });
    await startRun(page.request, second.task.id);
    const { run: secondRun } = await watchRun(page.request, second.task.id);
    expect(secondRun.status).toBe("done");
    expect(secondRun.artifact, "换风格后也应当有成品图").not.toBeNull();

    const firstBytes = await (await page.request.get(artifact!.url)).body();
    const secondBytes = await (await page.request.get(secondRun.artifact!.url)).body();
    expect(Buffer.compare(firstBytes, secondBytes), "风格不同时提示词不同，出图颜色应当不同").not.toBe(0);
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});
