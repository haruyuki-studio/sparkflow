import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { loginInBrowser } from "./support/auth";
import {
  KIND_LABELS,
  PURPOSE_LABELS,
  SLOT_KINDS,
  choosePurpose,
  createTask,
  dropTasks,
  paramOf,
  pickAsset,
  pickParam,
  readTask,
  uploadAsset,
  waitSettled,
  watchRun,
  startRun,
  type AssetKind,
  type Purpose,
  type UploadedAsset,
} from "./support/acceptance";

/**
 * 需求验收矩阵 §3.1 的 C05 / C06 / C08 / C09 / C10 / C11（参数与素材来源）。
 *
 * 参数组合的矩阵走真实接口建任务、再到详情页回读：向导一次只提交一组参数，
 * 逐组走界面只会让用例变慢，而「参数怎么落库、详情怎么回读」在接口与详情页上是同一条链路。
 * 向导本身要验的是「选择项齐不齐、能不能点」——那部分一定在界面上点。
 *
 * 出图走 mock 适配器（`playwright.config.ts` 给 webServer 传 `GENERATION_ADAPTER=mock`）。
 */

const RATIOS = ["4:3", "3:4", "1:1"] as const;
const MATERIALS = ["TPU", "复合布", "仿布", "棉麻"] as const;
const OUTPUT_SIZES = ["8K", "4K", "2K"] as const;
/** F-03：档位名与成品长边，详情「参数」把两者一起显示。 */
const SIZE_EDGES: Record<(typeof OUTPUT_SIZES)[number], number> = {
  "8K": 8192,
  "4K": 4096,
  "2K": 2048,
};
const SCENE_STYLES = ["奶油原木", "ins 简约", "复古法式", "原木日式"] as const;

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("C05 详情「素材来源」同时列出图案源图与场景底图，名字与任务字段一致", async ({ page }) => {
  const suffix = `C05-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { task, assets } = await createTask(page.request, { purpose: "compose", suffix });
    uploaded.push(...assets);

    await page.goto(`/tasks/${task.id}`);
    const panel = page.getByTestId("source-panel");
    await expect(panel).toBeVisible();

    // 双素材任务：两格都在，一格图案源图、一格场景底图。
    await expect(panel.locator("li")).toHaveCount(task.assets.length);
    await expect(panel).toContainText(KIND_LABELS.motif);
    await expect(panel).toContainText(KIND_LABELS.scene);

    // 名字与任务字段一一对应（顺序按接口给的槽位顺序）。
    const shown = (await panel.locator("li b").allInnerTexts()).map((text) => text.trim());
    expect(shown.sort()).toEqual(task.assets.map((asset) => asset.name).sort());
    for (const asset of task.assets) {
      expect(shown).toContain(asset.name);
    }
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C06 输出尺寸三档都在选择项里，提交后详情「参数」回读一致", async ({ page }) => {
  const suffix = `C06-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    // 选择项：第 2 步的三档 chip 都在，点哪一档就哪一档按下。
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);
    await page.goto("/tasks/new");
    await choosePurpose(page, PURPOSE_LABELS.seamless);
    await pickAsset(page, "motif", motif.name);
    await page.getByTestId("wizard-next").click();
    for (const size of OUTPUT_SIZES) {
      await expect(page.getByRole("button", { name: size, exact: true })).toBeVisible();
    }
    // F-03：档位名下面写明对应的成品长边，并说明超出上游上限的部分是上采样、不增加细节。
    await expect(page.getByText("8K = 长边 8192")).toBeVisible();
    await expect(page.getByText(/上采样，只补像素、不增加细节/)).toBeVisible();
    await pickParam(page, "4K");
    await pickParam(page, "2K");

    // 回读：三档各建一条任务，详情「参数」写的就是所选档位。
    for (const size of OUTPUT_SIZES) {
      const { task } = await createTask(page.request, {
        purpose: "seamless",
        suffix,
        outputSize: size,
        assets: [motif],
      });
      await page.goto(`/tasks/${task.id}`);
      await expect(page.getByTestId("param-panel")).toBeVisible();
      expect(await paramOf(page, "输出尺寸")).toBe(`${size}（长边 ${SIZE_EDGES[size]}）`);
      expect((await readTask(page.request, task.id)).task.outputSize).toBe(size);
    }
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C08 比例三档都在选择项里，提交后详情回读一致", async ({ page }) => {
  const suffix = `C08-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);
    await page.goto("/tasks/new");
    await choosePurpose(page, PURPOSE_LABELS.seamless);
    await pickAsset(page, "motif", motif.name);
    await page.getByTestId("wizard-next").click();
    for (const ratio of RATIOS) {
      await expect(page.getByRole("button", { name: ratio, exact: true })).toBeVisible();
    }
    await pickParam(page, "3:4");
    await pickParam(page, "1:1");

    for (const ratio of RATIOS) {
      const { task } = await createTask(page.request, {
        purpose: "seamless",
        suffix,
        ratio,
        assets: [motif],
      });
      await page.goto(`/tasks/${task.id}`);
      await expect(page.getByTestId("param-panel")).toBeVisible();
      expect(await paramOf(page, "比例")).toBe(ratio);
      expect((await readTask(page.request, task.id)).task.ratio).toBe(ratio);
    }
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C09 材质四档都在选择项里，提交后详情回读一致", async ({ page }) => {
  const suffix = `C09-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);
    await page.goto("/tasks/new");
    await choosePurpose(page, PURPOSE_LABELS.seamless);
    await pickAsset(page, "motif", motif.name);
    await page.getByTestId("wizard-next").click();
    for (const material of MATERIALS) {
      await expect(page.getByRole("button", { name: material, exact: true })).toBeVisible();
    }
    await pickParam(page, "棉麻");

    for (const material of MATERIALS) {
      const { task } = await createTask(page.request, {
        purpose: "seamless",
        suffix,
        material,
        assets: [motif],
      });
      await page.goto(`/tasks/${task.id}`);
      await expect(page.getByTestId("param-panel")).toBeVisible();
      expect(await paramOf(page, "材质质感")).toBe(material);
      expect((await readTask(page.request, task.id)).task.material).toBe(material);
    }
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C10 场景风格只在贴图合成与生成场景出现，白底处理与四方连续没有这一项", async ({ page }) => {
  const suffix = `C10-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];
  const purposes: Purpose[] = ["compose", "scene", "white", "seamless"];

  try {
    for (const purpose of purposes) {
      // 素材名带上用途：同一组用例里同类型素材会出现多次，名字重复就点不准。
      const assets = await Promise.all(
        SLOT_KINDS[purpose].map((kind: AssetKind) =>
          uploadAsset(page.request, `${suffix}-${purpose}`, kind),
        ),
      );
      uploaded.push(...assets);

      await page.goto("/tasks/new");
      await choosePurpose(page, PURPOSE_LABELS[purpose]);
      for (const [index, kind] of SLOT_KINDS[purpose].entries()) {
        await pickAsset(page, kind, assets[index]!.name);
      }
      await page.getByTestId("wizard-next").click();
      await expect(page.getByRole("button", { name: "4:3", exact: true })).toBeVisible();

      const hasSceneStyle = purpose === "compose" || purpose === "scene";
      for (const style of SCENE_STYLES) {
        const chip = page.getByRole("button", { name: style, exact: true });
        if (hasSceneStyle) {
          await expect(chip, `${PURPOSE_LABELS[purpose]} 应当有「${style}」`).toBeVisible();
        } else {
          await expect(chip, `${PURPOSE_LABELS[purpose]} 不该有「${style}」`).toHaveCount(0);
        }
      }
    }
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C11 「多图统一光影」开关可回读，开关不同则出图提示词不同", async ({ page }) => {
  const suffix = `C11-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    // 两条任务要共用同一组素材（名字相同，提示词里的素材行才相同），只差 unifyLight。
    for (const kind of SLOT_KINDS.compose) {
      uploaded.push(await uploadAsset(page.request, suffix, kind));
    }

    // 开着：走向导第 2 步，确认开关默认打开、能关能开，提交后任务跑完详情回读「开」。
    await page.goto("/tasks/new");
    await choosePurpose(page, PURPOSE_LABELS.compose);
    for (const [index, kind] of SLOT_KINDS.compose.entries()) {
      await pickAsset(page, kind, uploaded[index]!.name);
    }
    await page.getByTestId("wizard-next").click();
    // 场景风格显式点一次：接口侧也要传同一个值，否则两条任务的提示词会差两行、断言恒真。
    await pickParam(page, SCENE_STYLES[0]);

    const toggle = page.getByRole("switch", { name: "多图统一光影" });
    await expect(toggle, "「多图统一光影」默认打开").toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    await page.getByTestId("wizard-submit").click();
    await expect(page).toHaveURL(/\/tasks\/new\?task=/);
    const onTaskId = new URL(page.url()).searchParams.get("task");
    expect(onTaskId, "提交后地址里应带上任务 id").toBeTruthy();

    const settledOn = await waitSettled(page.request, onTaskId!);
    expect(settledOn.task.unifyLight).toBe(true);
    expect(settledOn.task.status).toBe("review");
    await page.goto(`/tasks/${onTaskId}`);
    await expect(page.getByTestId("param-panel")).toBeVisible();
    expect(await paramOf(page, "统一光影")).toBe("开");
    const onArtifact = settledOn.run?.artifact;
    expect(onArtifact, "开着统一光影的任务应当有成品图").not.toBeNull();

    // 关掉：同一组素材、同一组参数（含场景风格），只把开关关掉再跑一次。
    const closed = await createTask(page.request, {
      purpose: "compose",
      suffix,
      assets: uploaded,
      sceneStyle: SCENE_STYLES[0],
      unifyLight: false,
    });
    expect(closed.task.unifyLight).toBe(false);

    // 控制变量：除开关外两条任务的字段必须完全一致，否则下面的颜色差异不能归给提示词。
    // 少了这一条，日后任何一侧多带一个参数都会让断言重新变成恒真。
    const controlledOf = (task: typeof settledOn.task) => ({
      title: task.title,
      ratio: task.ratio,
      material: task.material,
      outputSize: task.outputSize,
      sceneStyle: task.sceneStyle,
      assets: task.assets.map((asset) => `${asset.role}:${asset.name}`),
    });
    expect(controlledOf(closed.task), "两条任务只应差 unifyLight").toEqual(
      controlledOf(settledOn.task),
    );

    await startRun(page.request, closed.task.id);
    const { run: offRun } = await watchRun(page.request, closed.task.id);
    expect(offRun.status).toBe("done");
    const offArtifact = offRun.artifact;
    expect(offArtifact, "关掉统一光影的任务也应当有成品图").not.toBeNull();

    await page.goto(`/tasks/${closed.task.id}`);
    expect(await paramOf(page, "统一光影")).toBe("关");

    // 提示词差异的可观测证据：mock 出图的颜色由提示词哈希决定（`mockColorOf`）。
    // 标题、参数与素材都相同，颜色不同就只剩提示词里多出的「统一主光方向与色温」这一行。
    const [onColor, offColor] = await Promise.all([
      pixelColor(page, onArtifact!.url),
      pixelColor(page, offArtifact!.url),
    ]);
    expect(onColor, "开关不同时提示词不同，出图颜色应当不同").not.toEqual(offColor);
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

/** 成品图左上角像素：mock 按提示词哈希画纯色，颜色就是提示词的指纹。 */
async function pixelColor(page: Page, url: string): Promise<string> {
  const response = await page.request.get(url);
  expect(response.status(), "取回成品图").toBe(200);
  const { data } = await sharp(await response.body())
    .raw()
    .toBuffer({ resolveWithObject: true });
  return `${data[0]},${data[1]},${data[2]}`;
}
