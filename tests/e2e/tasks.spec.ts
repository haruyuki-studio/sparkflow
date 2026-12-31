import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import pg from "pg";
import { clearTaskData } from "../support/clear-task-data";
import { loginInBrowser } from "./support/auth";

/**
 * 任务列表与五步向导前两步（MKACG-1070 AC-1、AC-2）。
 *
 * 本文件锁两件事：
 * 1. 从 `/tasks` 顶栏主操作进向导，选用途与素材、确认参数后生成任务，第 3 步挂上执行节点
 *    当场发起执行，落定后任务带着实际状态出现在列表里——这是「用途 → 素材 → 参数 → 执行」
 *    这条录入链路的端到端证据。
 * 2. 素材组合按用途判定：贴图合成要图案源图 + 场景底图，白底处理要白底底图，
 *    四方连续与生成场景要图案源图；配不齐时「下一步」禁用并写明缺哪一格。
 *
 * 3. 品类与承载物（MKACG-1096 AC-F06-4、AC-F06-5）：向导第 2 步能选「餐桌垫」「书桌」，
 *    建出来的任务在详情页参数面板上读回同样的值；白底处理没有承载物这一行。
 *
 * 4. 批量提交建出的草稿任务有「开始执行」入口（MKACG-1104 AC-2）：从列表进第一张草稿卡的
 *    详情点「开始执行」，不跳转、不改地址，任务由执行派生跑到待校验。
 *
 * 素材用真实字节走上传接口（`POST /api/assets`，素材库节点提供）：任务卡的缩略图要真的
 * 能取到图，往库里插一行没有文件的行会让这条链路看起来通、实际全是空框。
 * 截图落在 `test-results/shots/` 作为验收证据（任务列表、向导第 1 步、第 2 步、第 3 步）。
 */
const shots = path.join("test-results", "shots");

/** 1×1 的 PNG：只要能过魔数判定并渲染成一块颜色即可，用例不比对像素。 */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const KIND_LABELS = {
  motif: "图案源图",
  scene: "场景底图",
  white: "白底底图",
} as const;

type AssetKind = keyof typeof KIND_LABELS;

interface UploadedAsset {
  id: string;
  name: string;
  imageUrl: string;
}

function connectionString(): string {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("e2e 需要 DATABASE_URL");
  return value;
}

async function withPool<T>(run: (pool: pg.Pool) => Promise<T>): Promise<T> {
  const pool = new pg.Pool({ connectionString: connectionString() });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

/** 上传一张真图当素材，返回它的名字与读图地址（任务卡缩略图用的就是后者）。 */
async function uploadAsset(
  request: APIRequestContext,
  suffix: string,
  kind: AssetKind,
): Promise<UploadedAsset> {
  const name = `${KIND_LABELS[kind]} ${suffix}`;
  const response = await request.post("/api/assets", {
    multipart: {
      file: { name: `${suffix}-${kind}.png`, mimeType: "image/png", buffer: PNG_1X1 },
      name,
      kind,
    },
  });
  expect(response.status(), `上传${KIND_LABELS[kind]}素材应成功`).toBe(201);

  const body = (await response.json()) as { data: { asset: UploadedAsset } };
  return body.data.asset;
}

/** 任务状态的界面文案（与模块里的 `TASK_STATUS_LABELS` 一致；这里断言的是用户看得见的字）。 */
const STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  running: "进行中",
  review: "待校验",
  done: "已完成",
  failed: "失败",
};

/** 一个任务已有的执行条数：向导第 3 步挂上后，进页面就该有一条。 */
async function countRuns(request: APIRequestContext, taskId: string): Promise<number> {
  const body = (await (await request.get(`/api/tasks/${taskId}/runs`)).json()) as {
    data: { runs: unknown[] };
  };
  return body.data.runs.length;
}

/** 等执行落定并返回任务状态：自检有没有全通过交给自检决定，用例不去猜是哪一种。 */
async function waitSettled(request: APIRequestContext, taskId: string): Promise<string> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const body = (await (await request.get(`/api/tasks/${taskId}`)).json()) as {
      data: { task: { status: string } };
    };
    const status = body.data.task.status;
    if (status !== "draft" && status !== "running") return status;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`任务 ${taskId} 的执行没在 30 秒内落定`);
}

/** 任务标题里带着素材名，所以按后缀就能把用例自己造的任务清干净；素材连同文件走接口删。 */
async function dropData(
  request: APIRequestContext,
  suffix: string,
  assets: readonly UploadedAsset[],
): Promise<void> {
  await withPool(async (pool) => {
    // task_asset 随任务级联删除，删除任务后才能删素材（Restrict）。
    await pool.query(`DELETE FROM "task" WHERE "title" LIKE $1`, [`%${suffix}%`]);
  });
  for (const asset of assets) {
    const response = await request.delete(`/api/assets/${asset.id}`);
    expect([200, 404], `清理素材 ${asset.name}`).toContain(response.status());
  }
}

async function choosePurpose(page: Page, label: string): Promise<void> {
  // 限定在用途卡这一组里找：素材按钮的无障碍名来自素材名，库里可能有同样开头的素材。
  const card = page.getByTestId("purpose-options").getByRole("button", { name: label });
  await card.click();
  await expect(card).toHaveAttribute("aria-pressed", "true");
}

/** 打开某个槽位卡的弹窗，勾选给定素材并按底部主按钮确认写回槽位。 */
async function pickSlotAssets(
  page: Page,
  role: AssetKind,
  names: readonly string[],
  multiple: boolean,
  confirmCount = names.length,
): Promise<void> {
  const label = KIND_LABELS[role];
  await page.getByTestId(`slot-${role}`).click();
  const dialog = page.getByRole("dialog", { name: `选择${label}` });
  await expect(dialog).toBeVisible();
  for (const name of names) {
    const option = dialog.getByRole("button", { name, exact: true });
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
  }
  await dialog
    .getByRole("button", {
      name: multiple ? `确定选这 ${confirmCount} 张` : "确定",
      exact: true,
    })
    .click();
  await expect(dialog).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("AC-1 从任务列表进向导，选素材与参数后建任务、第 3 步就地执行并落到列表", async ({ page }) => {
  const suffix = `AC1-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    const scene = await uploadAsset(page.request, suffix, "scene");
    uploaded.push(motif, scene);
    const title = `贴图合成 · ${motif.name}`;

    await page.goto("/tasks");
    await page.getByTestId("topbar-main-action").click();
    await expect(page).toHaveURL("/tasks/new");

    // 第 1 步：步骤条五项，用途四选一，贴图合成要两格素材。
    const steps = page.getByRole("list", { name: "五步流程" });
    await expect(steps).toContainText("素材与用途");
    await expect(steps).toContainText("确认参数");
    await expect(steps).toContainText("执行");
    await expect(steps).toContainText("校验与评审");
    await expect(steps).toContainText("输出与交付");
    await choosePurpose(page, "贴图合成");

    // 规则提示条按设置页打开的通用规则拼装，不是写死的一句话：
    // 只断言行首与其中一条规则名，设置页文案调整时用例不该跟着红。
    const ruleNote = page.getByText(/^已按通用规则：/);
    await expect(ruleNote).toBeVisible();
    await expect(ruleNote).toContainText("四方连续要求");
    await pickSlotAssets(page, "motif", [motif.name], false);
    await pickSlotAssets(page, "scene", [scene.name], false);
    await page.screenshot({ path: path.join(shots, "tasks-wizard-step-1.png"), fullPage: true });

    await page.getByTestId("wizard-next").click();

    // 第 2 步：参数按设置页默认值预填，右侧摘要逐项列出用途、比例尺寸、材质与素材。
    const summary = page.getByText("任务摘要");
    await expect(summary).toBeVisible();
    await expect(page.getByRole("button", { name: "4:3" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "TPU" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "8K" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("贴图合成", { exact: true })).toBeVisible();
    await expect(page.getByText(`${motif.name} + ${scene.name}`)).toBeVisible();
    await page.screenshot({ path: path.join(shots, "tasks-wizard-step-2.png"), fullPage: true });

    await page.getByTestId("wizard-submit").click();

    // 第 3 步「执行」：执行节点挂在向导里，进页面就向 `/runs` 发起执行（设计 §7.5 第 3 步）。
    await expect(page).toHaveURL(/\/tasks\/new\?task=/);
    const created = page.getByTestId("task-created");
    await expect(created).toContainText(title);
    const wizardTaskId = new URL(page.url()).searchParams.get("task");
    expect(wizardTaskId, "保存成功后地址里应带上任务 id").toBeTruthy();
    // 四段执行计划按用途给出：贴图合成是 读取素材 → 贴图合成 → 自检 → 输出成品。
    await expect(created).toContainText("读取素材");
    await expect(created).toContainText("输出成品");
    await expect
      .poll(() => countRuns(page.request, wizardTaskId!), { message: "第 3 步挂上后应自动发起执行" })
      .toBeGreaterThan(0);
    await page.screenshot({ path: path.join(shots, "tasks-wizard-step-3.png"), fullPage: true });

    // 等这次执行落定，列表上才有一个稳定的状态可断。
    const settledStatus = await waitSettled(page.request, wizardTaskId!);
    const statusLabel = STATUS_LABELS[settledStatus] ?? settledStatus;

    // 列表出现该任务，卡片状态与接口给的一致（执行已在第 3 步跑过，不再是草稿）。
    await page.goto("/tasks");
    const card = page.getByRole("listitem").filter({ hasText: title });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(statusLabel);
    await expect(card).toContainText("贴图合成");
    await expect(card).toContainText("4:3 · TPU · 8K");
    // 计数行与列表同源：数出来的卡片数要和文案一致（别的用例可能留下任务，不写死 1 条）。
    const listed = await page.getByTestId("task-list").getByRole("listitem").count();
    await expect(page.getByTestId("task-count")).toHaveText(`${listed} 个任务`);

    // 任务卡缩略图：地址由素材模块给（`/api/files/assets/<id>`），拿卡片上真正渲染的那一条
    // 去请求，必须 200 且是图片 —— 地址拼错时列表看起来正常、实际全是空框。
    const thumbStyle = (await card.getByTestId("task-thumb").getAttribute("style")) ?? "";
    const thumbnailUrl = /\/api\/files\/assets\/[^"')]+/.exec(thumbStyle)?.[0];
    expect(thumbnailUrl, "任务卡应带上缩略图地址").toBeTruthy();
    const thumbnail = await page.request.get(thumbnailUrl!);
    expect(thumbnail.status()).toBe(200);
    expect(thumbnail.headers()["content-type"]).toMatch(/^image\//);

    await page.screenshot({ path: path.join(shots, "tasks-list.png"), fullPage: true });

    // 状态 chip 与搜索都作用在同一个列表上。
    await page.getByRole("link", { name: statusLabel }).click();
    await expect(page.getByRole("listitem").filter({ hasText: title })).toHaveCount(1);
    // 换到它不在的那个状态：同一个列表过滤后就不该再有这张卡。
    await page.getByRole("link", { name: statusLabel === "草稿" ? "已完成" : "草稿" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: title })).toHaveCount(0);
    await page.getByRole("link", { name: "全部" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: title })).toHaveCount(1);

    await page.getByLabel("搜索任务").fill(suffix);
    await page.getByLabel("搜索任务").press("Enter");
    await expect(page.getByRole("listitem").filter({ hasText: title })).toHaveCount(1);
    await page.getByLabel("搜索任务").fill("没有这个任务");
    await page.getByLabel("搜索任务").press("Enter");
    await expect(page.getByText("没有匹配的任务")).toBeVisible();
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-2 素材槽位按用途判定，配不齐时下一步禁用并写明缺哪一格", async ({ page }) => {
  const suffix = `AC2-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    const scene = await uploadAsset(page.request, suffix, "scene");
    const white = await uploadAsset(page.request, suffix, "white");
    uploaded.push(motif, scene, white);

    await page.goto("/tasks/new");
    const next = page.getByTestId("wizard-next");

    // 没选用途时没有任何槽位，也就无从配齐。
    await expect(next).toBeDisabled();
    await expect(page.getByText("先选一个用途", { exact: true })).toBeVisible();

    // 贴图合成 = 图案源图 + 场景底图：只配图案源图时禁用，补上场景底图才可用。
    await choosePurpose(page, "贴图合成");
    await pickSlotAssets(page, "motif", [motif.name], false);
    await expect(next).toBeDisabled();
    await expect(page.getByText("还缺场景底图")).toBeVisible();
    await pickSlotAssets(page, "scene", [scene.name], false);
    await expect(next).toBeEnabled();

    // 白底处理 = 白底底图：换用途后上一用途的槽位不再算数。
    await choosePurpose(page, "白底处理");
    await expect(next).toBeDisabled();
    await expect(page.getByText("还缺白底底图")).toBeVisible();
    await expect(page.getByText("选择图案源图")).toHaveCount(0);
    await pickSlotAssets(page, "white", [white.name], true);
    await expect(next).toBeEnabled();

    // 四方连续 = 图案源图：只要一格，没有场景底图这一格。
    await choosePurpose(page, "四方连续");
    await expect(next).toBeDisabled();
    await expect(page.getByText("还缺图案源图")).toBeVisible();
    await expect(page.getByText("选择场景底图")).toHaveCount(0);
    await pickSlotAssets(page, "motif", [motif.name], true);
    await expect(next).toBeEnabled();

    // 生成场景 = 图案源图，第 2 步才有场景风格。
    // 换用途时图案源图这一格沿用上一用途的选择，槽位卡直接显示已选素材名。
    await choosePurpose(page, "生成场景");
    await expect(page.getByTestId("slot-motif")).toContainText(motif.name);
    await page.getByTestId("wizard-next").click();
    await expect(page.getByRole("button", { name: "奶油原木" })).toBeVisible();

    // 白底处理没有场景风格这一项。
    await page.getByRole("button", { name: "上一步" }).click();
    await choosePurpose(page, "白底处理");
    await pickSlotAssets(page, "white", [white.name], true);
    await page.getByTestId("wizard-next").click();
    await expect(page.getByRole("button", { name: "奶油原木" })).toHaveCount(0);
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-2 空素材库打开槽位弹窗可上传新素材，上传后自动选中并留在 /tasks/new", async ({ page }) => {
  const suffix = `AC2U-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    // 空库前置：清掉任务与素材，槽位弹窗里才会出现「还没有{槽位名}」。
    await withPool(clearTaskData);
    await page.goto("/tasks/new");
    await choosePurpose(page, "白底处理");
    await page.getByTestId("slot-white").click();
    let dialog = page.getByRole("dialog", { name: "选择白底底图" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("还没有白底底图")).toBeVisible();
    await expect(dialog.getByRole("link", { name: "去素材库" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "上传新素材" }).click();

    // 上传弹窗：类型预设成槽位的类型，选文件后素材名按文件名预填。
    const upload = page.getByRole("dialog", { name: "上传素材" });
    await expect(upload).toBeVisible();
    await expect(upload.locator("#asset-upload-kind")).toHaveValue("white");
    await upload.locator("#asset-upload-file").setInputFiles({
      name: `${suffix}-white.png`,
      mimeType: "image/png",
      buffer: PNG_1X1,
    });
    await expect(upload.locator("#asset-upload-name")).toHaveValue(`${suffix}-white`);

    const [response] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.request().method() === "POST" && new URL(res.url()).pathname === "/api/assets",
      ),
      upload.getByRole("button", { name: "加入素材库" }).click(),
    ]);
    expect(response.status(), "上传新素材应成功").toBe(201);
    const asset = ((await response.json()) as { data: { asset: UploadedAsset } }).data.asset;
    uploaded.push(asset);

    // 上传成功：新素材自动选进槽位、弹窗关闭、地址不变，「下一步」配齐后可用。
    await expect(page).toHaveURL(/\/tasks\/new$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("slot-white")).toContainText(asset.name);
    await expect(page.getByTestId("wizard-next")).toBeEnabled();

    // 重开槽位弹窗：新素材已在候选里，并且是选中态。
    await page.getByTestId("slot-white").click();
    dialog = page.getByRole("dialog", { name: "选择白底底图" });
    await expect(
      dialog.getByRole("button", { name: asset.name, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-3 贴图合成两格弹窗各只列本类型，四方连续多选两张后仍建两个任务", async ({ page }) => {
  const suffix = `AC3-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motifs = [
      await uploadAsset(page.request, `${suffix}-a`, "motif"),
      await uploadAsset(page.request, `${suffix}-b`, "motif"),
    ];
    const scene = await uploadAsset(page.request, suffix, "scene");
    uploaded.push(...motifs, scene);

    await page.goto("/tasks/new");
    await choosePurpose(page, "贴图合成");

    // 图案源图槽位弹窗只列图案源图。
    await page.getByTestId("slot-motif").click();
    let dialog = page.getByRole("dialog", { name: "选择图案源图" });
    await expect(dialog.getByRole("button", { name: motifs[0].name, exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: motifs[1].name, exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: scene.name, exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: motifs[0].name, exact: true }).click();
    await dialog.getByRole("button", { name: "确定", exact: true }).click();

    // 场景底图槽位弹窗只列场景底图。
    await page.getByTestId("slot-scene").click();
    dialog = page.getByRole("dialog", { name: "选择场景底图" });
    await expect(dialog.getByRole("button", { name: scene.name, exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: motifs[0].name, exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: scene.name, exact: true }).click();
    await dialog.getByRole("button", { name: "确定", exact: true }).click();
    await expect(page.getByTestId("wizard-next")).toBeEnabled();

    // 切到四方连续：图案源图槽位沿用第一张；弹窗可多选，再勾第二张并确认。
    await choosePurpose(page, "四方连续");
    await expect(page.getByTestId("slot-motif")).toContainText(motifs[0].name);
    await pickSlotAssets(page, "motif", [motifs[1].name], true, 2);
    await expect(page.getByTestId("slot-motif")).toContainText(`${motifs[0].name} 等 2 张`);
    const next = page.getByTestId("wizard-next");
    await expect(next).toContainText("已选 2 张");
    await next.click();

    const submit = page.getByTestId("wizard-submit");
    await expect(submit).toHaveText("创建 2 个任务");
    await submit.click();
    await expect(page).toHaveURL(/\/tasks\?created=2$/);
    await expect(page.getByRole("listitem").filter({ hasText: suffix })).toHaveCount(2);
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F06-4 向导能选品类与承载物，详情页参数面板读回同样的值", async ({ page }) => {
  const suffix = `F06-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    const scene = await uploadAsset(page.request, suffix, "scene");
    uploaded.push(motif, scene);

    await page.goto("/tasks/new");
    await choosePurpose(page, "贴图合成");
    await pickSlotAssets(page, "motif", [motif.name], false);
    await pickSlotAssets(page, "scene", [scene.name], false);
    await page.getByTestId("wizard-next").click();

    // 品类对四条用途都有，默认「桌布」；承载物只在贴图合成与生成场景出现，默认「餐桌」。
    // 品类与承载物有同字开头的选项（餐桌垫 / 餐桌），按无障碍名精确匹配，别让「餐桌」也命中「餐桌垫」。
    const categoryChip = page.getByRole("button", { name: "餐桌垫", exact: true });
    const surfaceChip = page.getByRole("button", { name: "书桌", exact: true });
    await expect(page.getByRole("button", { name: "桌布", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("button", { name: "餐桌", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await categoryChip.click();
    await surfaceChip.click();
    await expect(categoryChip).toHaveAttribute("aria-pressed", "true");
    await expect(surfaceChip).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: path.join(shots, "tasks-wizard-step-2-category.png"), fullPage: true });

    await page.getByTestId("wizard-submit").click();
    await expect(page).toHaveURL(/\/tasks\/new\?task=/);
    const taskId = new URL(page.url()).searchParams.get("task");
    expect(taskId, "保存成功后地址里应带上任务 id").toBeTruthy();

    // 详情页参数面板与向导里选的是同一份值：品类两处一致，承载物两处一致。
    await page.goto(`/tasks/${taskId}`);
    const panel = page.getByTestId("param-panel");
    await expect(panel).toContainText("品类");
    await expect(panel).toContainText("餐桌垫");
    await expect(panel).toContainText("承载物");
    await expect(panel).toContainText("书桌");
    await page.screenshot({ path: path.join(shots, "tasks-detail-category.png"), fullPage: true });
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F06-5 白底任务的详情页没有承载物行，品类照常显示", async ({ page }) => {
  const suffix = `F06W-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const white = await uploadAsset(page.request, suffix, "white");
    uploaded.push(white);

    const created = await page.request.post("/api/tasks", {
      data: {
        purpose: "white",
        assetIds: [{ role: "white", assetId: white.id }],
        ratio: "1:1",
        material: "棉麻",
        outputSize: "4K",
        category: "洗衣机垫",
        unifyLight: true,
      },
    });
    expect(created.status(), "白底任务应当建得出来").toBe(201);
    const body = (await created.json()) as { data: { task: { id: string } } };
    const taskId = body.data.task.id;

    // 承载物只对贴图合成与生成场景有意义：白底处理带上它会被接口挡住。
    const rejected = await page.request.post("/api/tasks", {
      data: {
        purpose: "white",
        assetIds: [{ role: "white", assetId: white.id }],
        ratio: "1:1",
        material: "棉麻",
        outputSize: "4K",
        surface: "书桌",
      },
    });
    expect(rejected.status(), "白底处理不该收承载物").toBe(400);

    await page.goto(`/tasks/${taskId}`);
    const panel = page.getByTestId("param-panel");
    await expect(panel).toContainText("品类");
    await expect(panel).toContainText("洗衣机垫");
    await expect(panel).not.toContainText("承载物");
    await page.screenshot({ path: path.join(shots, "tasks-detail-white.png"), fullPage: true });
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F04-4 勾三张图案源图一次建三个任务，列表新增三张卡且参数一致", async ({ page }) => {
  const suffix = `F04-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    // 三张素材名字必须能区分：按无障碍名勾选，同名会让「勾了哪张」变得不可断言。
    const motifs = [
      await uploadAsset(page.request, `${suffix}-a`, "motif"),
      await uploadAsset(page.request, `${suffix}-b`, "motif"),
      await uploadAsset(page.request, `${suffix}-c`, "motif"),
    ];
    uploaded.push(...motifs);

    await page.goto("/tasks/new");
    await choosePurpose(page, "生成场景");

    // 生成场景只有一格图案源图，这一格可多选：弹窗里三张都勾上，槽位卡报出首张与张数，按钮上也要报出已选张数。
    await pickSlotAssets(page, "motif", motifs.map((motif) => motif.name), true);
    await expect(page.getByTestId("slot-motif")).toContainText(`${motifs[0].name} 等 3 张`);
    const next = page.getByTestId("wizard-next");
    await expect(next).toContainText("已选 3 张");
    await page.screenshot({ path: path.join(shots, "tasks-batch-step-1.png"), fullPage: true });

    await next.click();

    // 第 2 步：整批共用一组参数，摘要里先说清这一批会建几个任务。
    await expect(page.getByText("这一批会建 3 个任务，参数与场景风格都相同。")).toBeVisible();
    await page.getByRole("button", { name: "4K", exact: true }).click();
    await page.getByRole("button", { name: "ins 简约", exact: true }).click();
    await expect(page.getByRole("button", { name: "4K", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("button", { name: "ins 简约", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.screenshot({ path: path.join(shots, "tasks-batch-step-2.png"), fullPage: true });

    const submit = page.getByTestId("wizard-submit");
    await expect(submit).toHaveText("创建 3 个任务");
    await submit.click();

    // 批量提交建完直接回列表（不再进单条的「执行」步骤）。
    await expect(page).toHaveURL(/\/tasks\?created=3$/);

    const cards = page.getByRole("listitem").filter({ hasText: suffix });
    await expect(cards).toHaveCount(3);
    for (const motif of motifs) {
      const card = page.getByRole("listitem").filter({ hasText: motif.name });
      await expect(card).toHaveCount(1);
      // 卡片上的参数行是 `比例 · 材质 · 输出尺寸`：整批共用同一组值。
      await expect(card).toContainText("4:3 · TPU · 4K");
    }
    await page.screenshot({ path: path.join(shots, "tasks-batch-list.png"), fullPage: true });

    // 库里也必须是三条各自独立的任务：场景风格卡片上不显示，只有查库才能证明它落对了。
    const rows = await withPool(async (pool) => {
      const result = await pool.query(
        `SELECT "title", "ratio", "material", "output_size", "scene_style" FROM "task" WHERE "title" LIKE $1`,
        [`%${suffix}%`],
      );
      // 列名是库里的下划线写法（prisma 的 @map），这里按库断而不是按接口断。
      return result.rows as {
        title: string;
        ratio: string;
        material: string;
        output_size: string;
        scene_style: string | null;
      }[];
    });
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.title).sort()).toEqual(
      motifs.map((motif) => `生成场景 · ${motif.name}`).sort(),
    );
    for (const row of rows) {
      expect(row).toMatchObject({
        ratio: "4:3",
        material: "TPU",
        output_size: "4K",
        scene_style: "ins 简约",
      });
    }
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F04-5 批量提交后列表页提示已建三个任务，换筛选后提示消失", async ({ page }) => {
  const suffix = `F04N-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motifs = [
      await uploadAsset(page.request, `${suffix}-a`, "motif"),
      await uploadAsset(page.request, `${suffix}-b`, "motif"),
      await uploadAsset(page.request, `${suffix}-c`, "motif"),
    ];
    uploaded.push(...motifs);

    await page.goto("/tasks/new");
    await choosePurpose(page, "生成场景");
    await pickSlotAssets(page, "motif", motifs.map((motif) => motif.name), true);
    await page.getByTestId("wizard-next").click();
    await page.getByTestId("wizard-submit").click();

    // 提示是这次跳转的交接信息：条数与真正建出来的任务数一致，不写死。
    const notice = page.getByTestId("tasks-created-notice");
    await expect(notice).toHaveText("已建 3 个任务");
    await expect(page.getByRole("listitem").filter({ hasText: suffix })).toHaveCount(3);
    const listed = await page.getByTestId("task-list").getByRole("listitem").count();
    await expect(page.getByTestId("task-count")).toHaveText(`${listed} 个任务`);
    await page.screenshot({ path: path.join(shots, "tasks-batch-notice.png"), fullPage: true });

    // 换一次筛选就该回到干净列表：提示只属于刚提交完的那一次跳转。
    await page.getByRole("link", { name: "全部" }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(notice).toHaveCount(0);
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-1104-2 批量提交建草稿后，从列表进详情点「开始执行」就能跑起来", async ({ page }) => {
  const suffix = `AC1104-2-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motifs = [
      await uploadAsset(page.request, `${suffix}-a`, "motif"),
      await uploadAsset(page.request, `${suffix}-b`, "motif"),
    ];
    uploaded.push(...motifs);

    await page.goto("/tasks/new");
    await choosePurpose(page, "生成场景");
    await pickSlotAssets(page, "motif", motifs.map((motif) => motif.name), true);
    await page.getByTestId("wizard-next").click();
    await page.getByTestId("wizard-submit").click();

    // 批量提交落回列表：两条任务都是草稿，没有自动开跑。
    await expect(page).toHaveURL(/\/tasks\?created=2$/);
    await expect(page.getByTestId("tasks-created-notice")).toHaveText("已建 2 个任务");
    const cards = page.getByRole("listitem").filter({ hasText: suffix });
    await expect(cards).toHaveCount(2);

    // 点第一张草稿卡的「查看」进详情，再点「开始执行」。
    const firstCard = cards.first();
    const firstTitle = (await firstCard.locator("p").first().innerText()).trim();
    await firstCard.getByRole("link", { name: "查看" }).click();
    await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
    const taskId = page.url().split("/").pop()!;
    await expect(page.getByTestId("task-title")).toHaveText(firstTitle);
    expect(await countRuns(page.request, taskId), "批量建出的草稿还没执行过").toBe(0);

    const start = page.getByTestId("detail-action-start");
    await expect(start).toBeVisible();
    await start.click();
    await expect(page.getByTestId("toast").filter({ hasText: "已开始执行" })).toBeVisible();
    // 不跳转、不改地址：点完就留在详情页看进度。
    await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`));

    // 执行真在 worker 里跑起来：轮询到落定，页面自己刷新出待校验的动作。
    await expect
      .poll(() => countRuns(page.request, taskId), { message: "开始执行应入队一条执行" })
      .toBeGreaterThan(0);
    const settled = await waitSettled(page.request, taskId);
    expect(["review", "done"], "执行落定后任务不再停在草稿").toContain(settled);
    await expect(page.getByTestId("detail-action-start")).toHaveCount(0, { timeout: 30_000 });
    await expect(
      page.getByTestId("detail-action-rework").or(page.getByTestId("detail-action-approve")),
    ).toBeVisible({ timeout: 30_000 });
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F04 多选后切到贴图合成，每格只留第一张素材", async ({ page }) => {
  const suffix = `F04S-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motifs = [
      await uploadAsset(page.request, `${suffix}-a`, "motif"),
      await uploadAsset(page.request, `${suffix}-b`, "motif"),
      await uploadAsset(page.request, `${suffix}-c`, "motif"),
    ];
    uploaded.push(...motifs);

    await page.goto("/tasks/new");
    await choosePurpose(page, "四方连续");
    await pickSlotAssets(page, "motif", motifs.map((motif) => motif.name), true);
    await expect(page.getByTestId("slot-motif")).toContainText(`${motifs[0].name} 等 3 张`);
    await expect(page.getByTestId("wizard-next")).toContainText("已选 3 张");

    // 贴图合成一格只放一张：从可多选的用途带过来的余量要截掉，只留第一张。
    // 不截的话槽位卡会写「等 3 张」、摘要列三个名字，而单条提交只挂第一张。
    await choosePurpose(page, "贴图合成");
    await expect(page.getByTestId("slot-motif")).toContainText(motifs[0].name);
    await expect(page.getByText("等 3 张")).toHaveCount(0);
    await expect(page.getByTestId("wizard-next")).toHaveText("下一步");
    await page.getByTestId("slot-motif").click();
    const dialog = page.getByRole("dialog", { name: "选择图案源图" });
    await expect(dialog.getByRole("button", { name: motifs[0].name, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    for (const motif of motifs.slice(1)) {
      await expect(dialog.getByRole("button", { name: motif.name, exact: true })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F08-3 向导选自定义尺寸填 1024 与 1536，建任务成功且详情页显示 1024×1536", async ({ page }) => {
  const suffix = `F08C-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);

    await page.goto("/tasks/new");
    await choosePurpose(page, "四方连续");
    await pickSlotAssets(page, "motif", [motif.name], true);
    await page.getByTestId("wizard-next").click();

    // 输出尺寸 chips 末尾是「自定义」：点了露出宽、高两个像素输入框。
    const customChip = page.getByRole("button", { name: "自定义", exact: true });
    await expect(customChip).toHaveAttribute("aria-pressed", "false");
    await customChip.click();
    await expect(customChip).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("宽（像素）").fill("1024");
    await page.getByLabel("高（像素）").fill("1536");

    // 右栏摘要跟着输入框走，像素串写成可读的「宽×高」。
    await expect(page.getByText("1024×1536")).toBeVisible();
    await page.screenshot({ path: path.join(shots, "tasks-wizard-custom-size.png"), fullPage: true });

    await page.getByTestId("wizard-submit").click();
    await expect(page).toHaveURL(/\/tasks\/new\?task=/);
    const taskId = new URL(page.url()).searchParams.get("task");
    expect(taskId, "保存成功后地址里应带上任务 id").toBeTruthy();

    // 详情页参数面板读回同一组像素。
    await page.goto(`/tasks/${taskId}`);
    const panel = page.getByTestId("param-panel");
    await expect(panel).toContainText("输出尺寸");
    await expect(panel).toContainText("1024×1536");
    await page.screenshot({ path: path.join(shots, "tasks-detail-custom-size.png"), fullPage: true });

    // 库里存的就是提交的 `宽x高` 像素串（管线读的就是这个值）。
    const stored = (await (await page.request.get(`/api/tasks/${taskId}`)).json()) as {
      data: { task: { outputSize: string } };
    };
    expect(stored.data.task.outputSize).toBe("1024x1536");
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F08-4 自定义尺寸填 1000 与 1000 时原位报错，不发建任务请求", async ({ page }) => {
  const suffix = `F08E-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);

    await page.goto("/tasks/new");
    await choosePurpose(page, "四方连续");
    await pickSlotAssets(page, "motif", [motif.name], true);
    await page.getByTestId("wizard-next").click();
    await page.getByRole("button", { name: "自定义", exact: true }).click();
    await page.getByLabel("宽（像素）").fill("1000");
    await page.getByLabel("高（像素）").fill("1000");

    const posted: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/tasks") {
        posted.push(request.url());
      }
    });

    await page.getByTestId("wizard-submit").click();

    // 错误就地显示在尺寸输入框下面，页面仍停在向导第 2 步。
    await expect(page.getByText("尺寸像素要 512–8192 之间、32 的倍数")).toBeVisible();
    await expect(page).toHaveURL(/\/tasks\/new$/);
    await page.screenshot({ path: path.join(shots, "tasks-wizard-custom-size-error.png"), fullPage: true });
    expect(posted, "不合规的尺寸不该发出建任务请求").toEqual([]);

    const created = await withPool(async (pool) => {
      const result = await pool.query(`SELECT COUNT(*)::int AS count FROM "task" WHERE "title" LIKE $1`, [
        `%${suffix}%`,
      ]);
      return result.rows[0] as { count: number };
    });
    expect(created.count, "库里不该留下这次提交的任务").toBe(0);
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});

test("AC-F08-5 仍能选 8K 档位建任务，详情页显示 8K（长边 8192）", async ({ page }) => {
  const suffix = `F08K-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);

    await page.goto("/tasks/new");
    await choosePurpose(page, "四方连续");
    await pickSlotAssets(page, "motif", [motif.name], true);
    await page.getByTestId("wizard-next").click();

    // 从「自定义」切回档位：自定义入口不影响原有三档，输入框收起来。
    await page.getByRole("button", { name: "自定义", exact: true }).click();
    const eightK = page.getByRole("button", { name: "8K", exact: true });
    await eightK.click();
    await expect(eightK).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("宽（像素）")).toHaveCount(0);

    await page.getByTestId("wizard-submit").click();
    await expect(page).toHaveURL(/\/tasks\/new\?task=/);
    const taskId = new URL(page.url()).searchParams.get("task");
    expect(taskId, "保存成功后地址里应带上任务 id").toBeTruthy();

    await page.goto(`/tasks/${taskId}`);
    const panel = page.getByTestId("param-panel");
    await expect(panel).toContainText("输出尺寸");
    await expect(panel).toContainText("8K（长边 8192）");

    const stored = (await (await page.request.get(`/api/tasks/${taskId}`)).json()) as {
      data: { task: { outputSize: string } };
    };
    expect(stored.data.task.outputSize).toBe("8K");
  } finally {
    await dropData(page.request, suffix, uploaded);
  }
});
