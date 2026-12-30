import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import pg from "pg";
import sharp from "sharp";
import { ensureAccount, loginInBrowser } from "./support/auth";

/**
 * 任务详情的端到端验收（MKACG-1076 / PRD AC-03-5、AC-03-7、AC-05-2、AC-05-5、AC-05-8、AC-06-6）。
 *
 * 本文件锁四件事：
 * 1. 从任务列表点「查看」进详情，页头、成品图、素材与参数、底部动作都在；
 *    草稿任务的动作是「开始执行」「继续配置」与「删除」，继续配置能改参数（PATCH 生效），
 *    保存后仍能点「开始执行」在详情页就地开跑，开跑后立刻切成进行中、动作条不再留开始执行（MKACG-1104）。
 * 2. 执行跑完且五项自检未全通过时任务停在待校验，底部给「仍然通过」与「按建议重做」；
 *    点「仍然通过」后任务变已完成，成品图与配套文案都还在（AC-03-5）。
 * 3. 四方连续详情页的接缝落差条与自检接口给的结论逐字一致（AC-2）。
 * 4. 删除要二次确认，确认后任务从列表消失、再查接口是 404（AC-03-7）。
 *
 * 任务用真接口造：素材走 `POST /api/assets` 上传真图，任务走 `POST /api/tasks`，
 * 执行走 `POST /api/tasks/[id]/runs`。这样详情页读到的每一块数据都来自线上那条链路。
 * mock 出图默认是纯色，接缝落差恒为 0，所以接缝两项通过、其余三项没有视觉结论（AC-05-8 的未判定态）；
 * 材质里写 `mock:seam-broken` 时 mock 在右缘压一条亮带，落差真的超过阈值（MKACG-1089）。
 */

const shots = path.join("test-results", "shots");

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? "./data/uploads");

/** 1×1 的 PNG：只要能过魔数判定并渲染成一块颜色即可，用例不比对像素。 */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

interface TaskBody {
  id: string;
  title: string;
  purpose: string;
  status: string;
  ratio: string | null;
  material: string | null;
}

interface ValidationBody {
  run: { id: string; attempt: number; status: string } | null;
  checks: { key: string; name: string; passed: boolean | null }[];
  seam: { ratio: number; threshold: number; passed: boolean; display: string } | null;
  allPassed: boolean;
}

interface Created {
  task: TaskBody;
  assetId: string;
}

/** 造一条四方连续任务：上传一张图案源图，再按用途建任务（这个用途只要图案源图一格）。 */
async function createSeamlessTask(
  request: APIRequestContext,
  suffix: string,
  material: string,
): Promise<Created> {
  const upload = await request.post("/api/assets", {
    multipart: {
      file: { name: `${suffix}.png`, mimeType: "image/png", buffer: PNG_1X1 },
      name: `四方连续纹样 e2e-${suffix}`,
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
      material,
      outputSize: "8K",
      unifyLight: true,
    },
  });
  expect(created.status(), "创建任务应成功").toBe(201);
  const body = (await created.json()) as { data: { task: TaskBody } };
  return { task: body.data.task, assetId: uploaded.data.asset.id };
}

/** 每次连库做完就关：夹具只在建任务与清库时用。 */
async function withDb<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("e2e 需要 DATABASE_URL");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

interface Seeded {
  taskId: string;
  assetId: string;
  storageKey: string;
  title: string;
}

/**
 * 夹具：一条四方连续任务 + 图案源图，直连测试库插入。
 *
 * 材质质感在接口上是枚举（TPU / 复合布 / 仿布 / 棉麻），塞不进 mock 脚本标记，
 * 所以这里照 `pipeline.spec.ts` 的做法直接落库：`material` 同时是给上游的参数与标记的载体。
 */
async function seedSeamlessTask(material: string): Promise<Seeded> {
  const taskId = randomUUID();
  const assetId = randomUUID();
  const storageKey = `assets/e2e-${assetId}`;
  const title = "断花四方连续 e2e";

  const target = path.resolve(UPLOAD_DIR, storageKey);
  await mkdir(path.dirname(target), { recursive: true });
  const bytes = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 120, g: 90, b: 60 } },
  })
    .png()
    .toBuffer();
  await writeFile(target, bytes);

  await withDb(async (client) => {
    await client.query(
      `INSERT INTO "task"
         (id, title, purpose, status, ratio, material, output_size, scene_style, unify_light, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
      [taskId, title, "seamless", "draft", "1:1", material, "1024x1024", null, true],
    );
    await client.query(
      `INSERT INTO "asset" (id, name, kind, file_name, storage_key, mime_type, size)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [assetId, "断花 e2e 纹样", "motif", "e2e-seam.png", storageKey, "image/png", bytes.byteLength],
    );
    await client.query(`INSERT INTO "task_asset" (task_id, role, asset_id) VALUES ($1, $2, $3)`, [
      taskId,
      "motif",
      assetId,
    ]);
  });

  return { taskId, assetId, storageKey, title };
}

/** 清掉夹具：任务走接口删（顺带删成品图文件），素材行与文件自己删。 */
async function dropSeededTask(request: APIRequestContext, seeded: Seeded): Promise<void> {
  await request.delete(`/api/tasks/${seeded.taskId}`);
  await withDb(async (client) => {
    await client.query(`DELETE FROM "asset" WHERE id = $1`, [seeded.assetId]);
  });
  await rm(path.resolve(UPLOAD_DIR, seeded.storageKey), { force: true });
}

async function dropTask(request: APIRequestContext, created: Created): Promise<void> {
  await request.delete(`/api/tasks/${created.task.id}`);
  await request.delete(`/api/assets/${created.assetId}`);
}

/** GET /api/tasks/[id] 的统一信封：任务、自检、最近一次执行、配套文案一起给。 */
async function readTask(
  request: APIRequestContext,
  taskId: string,
): Promise<{ task: TaskBody; validation: ValidationBody }> {
  const response = await request.get(`/api/tasks/${taskId}`);
  expect(response.status(), "读任务详情").toBe(200);
  const body = (await response.json()) as {
    data: { task: TaskBody; validation: ValidationBody };
  };
  return body.data;
}

interface RunMeta {
  id: string;
  attempt: number;
  status: string;
  artifact: { url: string } | null;
}

/** `GET /api/tasks/[id]/runs` 的第一条：最近一次执行，带成品图地址。 */
async function latestRun(request: APIRequestContext, taskId: string): Promise<RunMeta> {
  const response = await request.get(`/api/tasks/${taskId}/runs`);
  expect(response.status(), "读执行历史").toBe(200);
  const body = (await response.json()) as { data: { runs: RunMeta[] } };
  const latest = body.data.runs[0];
  if (!latest) throw new Error("任务应当至少有一条执行记录");
  return latest;
}

interface CopyDocEntry {
  taskId: string;
  blocks: { key: string }[];
}

/** 文案清单里属于这条任务的那一条（AC-06-6：「能从 GET /api/copy-docs 读到」）。 */
async function copyDocEntry(
  request: APIRequestContext,
  taskId: string,
): Promise<CopyDocEntry | null> {
  const response = await request.get("/api/copy-docs");
  expect(response.status(), "读文案清单").toBe(200);
  const body = (await response.json()) as { data: { entries: CopyDocEntry[] } };
  return body.data.entries.find((entry) => entry.taskId === taskId) ?? null;
}

/** 设置里「完成后自动生成文案」：AC-06-6 要试关掉与打开两种。 */
async function setAutoCopy(request: APIRequestContext, on: boolean): Promise<void> {
  const response = await request.patch("/api/settings", { data: { autoCopy: on } });
  expect(response.status(), "改自动生成开关").toBe(200);
}
/** 开一轮执行并等它落定：执行真在 worker 里跑，只能轮询等。 */
async function runUntilSettled(request: APIRequestContext, taskId: string): Promise<string> {
  const started = await request.post(`/api/tasks/${taskId}/runs`, { data: {} });
  expect([200, 202], "发起执行").toContain(started.status());

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await request.get(`/api/tasks/${taskId}/runs`);
    expect(response.status(), "读执行历史").toBe(200);
    const body = (await response.json()) as { data: { runs: { status: string }[] } };
    const latest = body.data.runs[0];
    if (latest && (latest.status === "done" || latest.status === "failed")) return latest.status;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("执行没有在 60 秒内结束");
}

/** 进入任务详情：从列表点「查看」进，顺带证明列表到详情的链路是通的。 */
async function openDetailFromList(page: Page, taskId: string, title: string): Promise<void> {
  await page.goto("/tasks");
  const card = page.getByTestId("task-list").locator("li").filter({ hasText: title });
  await expect(card, "任务应出现在列表里").toHaveCount(1);
  await card.getByRole("link", { name: "查看" }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`));
  await expect(page.getByTestId("page-eyebrow")).toHaveText("任务详情");
  await expect(page.getByTestId("task-title")).toHaveText(title);
}

test.describe("任务详情", () => {
  // 浏览器上下文与 `request` 各自持有 cookie：页面在页面上登录，接口用 ensureAccount。
  test.beforeEach(async ({ request }) => {
    await ensureAccount(request);
  });

  test("AC-05-8 AC-1104-3 草稿继续配置改完参数后仍能开始执行：留在详情页跑到待校验", async ({
    page,
    request,
  }) => {
    await loginInBrowser(page);
    const created = await createSeamlessTask(request, "draft", "TPU");
    try {
      await openDetailFromList(page, created.task.id, created.task.title);

      // 草稿给「开始执行」（主）+「继续配置」+「删除」，没有通过类动作。
      await expect(page.getByTestId("detail-action-start")).toBeVisible();
      await expect(page.getByTestId("detail-action-continue")).toBeVisible();
      await expect(page.getByTestId("detail-action-delete")).toBeVisible();
      await expect(page.getByTestId("detail-action-approve")).toHaveCount(0);
      await expect(page.getByTestId("detail-action-manual-approve")).toHaveCount(0);
      await expect(page.getByTestId("detail-actions").getByRole("button")).toHaveCount(3);

      // 还没执行：没有接缝结论，按「未判定」写，不伪造通过（AC-05-8）。
      await expect(page.getByTestId("seam-note")).toHaveText("原始输出接缝落差未判定");
      await expect(page.getByTestId("artifact-frame")).toContainText("还没有成品图");
      await page.screenshot({ path: path.join(shots, "task-detail-draft.png"), fullPage: true });

      await page.getByTestId("detail-action-continue").click();
      await page.getByLabel("材质质感").selectOption("棉麻");
      await page.getByTestId("params-submit").click();
      await expect(page.getByTestId("toast").filter({ hasText: "参数已更新" })).toBeVisible();

      // 右栏参数跟着新值走，接口里也确实落了库。
      await expect(page.getByTestId("param-panel")).toContainText("棉麻");
      expect((await readTask(request, created.task.id)).task.material).toBe("棉麻");

      // 继续配置保存完不吞掉开始执行：任务仍是草稿，主按钮还在（MKACG-1104 AC-3）。
      expect((await readTask(request, created.task.id)).task.status).toBe("draft");
      await expect(page.getByTestId("detail-action-start")).toBeVisible();

      await page.getByTestId("detail-action-start").click();
      await expect(page.getByTestId("toast").filter({ hasText: "已开始执行" })).toBeVisible();
      // 不跳转：点完就留在详情页，进度由页面自己接上。
      await expect(page).toHaveURL(new RegExp(`/tasks/${created.task.id}$`));

      // 开跑就切进行中：worker 认领前显示状态也已由最新执行派生，动作条不留「开始执行」与
      // 「继续配置」，免得再次发起把在跑的执行顶掉、或改参数撞上 409（MKACG-1104）。
      await expect(page.getByTestId("task-status")).toHaveText("进行中");
      await expect(page.getByTestId("detail-action-start")).toHaveCount(0);
      await expect(page.getByTestId("detail-action-continue")).toHaveCount(0);

      // 执行真在 worker 里跑：接口轮询到落定，页面自己刷新出待校验的动作。
      await expect
        .poll(async () => (await readTask(request, created.task.id)).task.status, { timeout: 60_000 })
        .toBe("review");
      expect((await latestRun(request, created.task.id)).status).toBe("done");
      await expect(page.getByTestId("detail-action-rework")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("detail-action-start")).toHaveCount(0);
      // 开始执行不改参数：材质还是刚才保存的棉麻。
      expect((await readTask(request, created.task.id)).task.material).toBe("棉麻");
    } finally {
      await dropTask(request, created);
    }
  });

  test("AC-03-5 AC-05-2 待校验未全通过：接缝条与自检一致，仍然通过后变已完成且成品图与文案都在", async ({
    page,
    request,
  }) => {
    await loginInBrowser(page);
    const created = await createSeamlessTask(request, "review", "TPU");
    try {
      expect(await runUntilSettled(request, created.task.id), "执行应跑完").toBe("done");

      const detail = await readTask(request, created.task.id);
      const validation = detail.validation;
      expect(detail.task.status, "自检未全通过时任务停在待校验").toBe("review");
      expect(validation.allPassed).toBe(false);
      expect(validation.seam, "四方连续应有接缝结论").not.toBeNull();

      await openDetailFromList(page, created.task.id, created.task.title);

      // AC-2：详情页的接缝落差条与自检结论逐字一致。
      await expect(page.getByTestId("seam-note")).toHaveText(validation.seam!.display);
      await expect(page.getByTestId("seam-note")).toContainText("阈值 1.3");

      // 未全通过时给「按建议重做」与「仍然通过」，不给「通过并完成」。
      await expect(page.getByTestId("detail-action-rework")).toBeVisible();
      await expect(page.getByTestId("detail-action-manual-approve")).toBeVisible();
      await expect(page.getByTestId("detail-action-approve")).toHaveCount(0);
      await page.screenshot({ path: path.join(shots, "task-detail-review.png"), fullPage: true });

      await page.getByTestId("detail-action-manual-approve").click();
      await expect(page.getByTestId("toast")).toContainText("已仍然通过");

      // AC-03-5：点「仍然通过」后任务变已完成。
      await expect(page.getByTestId("task-title").locator("xpath=..").getByText("已完成")).toBeVisible({
        timeout: 15000,
      });
      expect((await readTask(request, created.task.id)).task.status).toBe("done");

      // 成品图与配套文案都在：文案由 approve 之后的入队生成，所以要等 worker 跑完。
      await expect(page.getByTestId("artifact-frame").locator("img")).toBeVisible();
      await expect(async () => {
        await page.reload();
        await expect(page.getByTestId("copy-blocks")).toBeVisible({ timeout: 2000 });
      }).toPass({ timeout: 40000 });
      await expect(page.getByTestId("copy-panel")).toContainText("复制全部");
      // 开关打开时自动生成：清单接口也读得到这条任务的四块文案（AC-06-6 的打开态）。
      const listed = await copyDocEntry(request, created.task.id);
      expect(listed?.blocks.length, "文案清单里应有四块").toBe(4);
      await page.screenshot({ path: path.join(shots, "task-detail-done.png"), fullPage: true });

      // 已完成的任务不再给通过类动作，只剩删除。
      await expect(page.getByTestId("detail-actions").getByRole("button")).toHaveCount(1);
      await expect(page.getByTestId("detail-action-delete")).toBeVisible();
    } finally {
      await dropTask(request, created);
    }
  });

  test("AC-1089 断花的四方连续：接缝条显示未通过与数值，成品图照样能下载", async ({
    page,
    request,
  }) => {
    await loginInBrowser(page);
    // 材质里带 mock 的断花标记：mock 在右缘压一条亮带，首末列色差远大于相邻列。
    const seeded = await seedSeamlessTask("TPU mock:seam-broken");
    try {
      expect(await runUntilSettled(request, seeded.taskId), "执行应跑完").toBe("done");

      const detail = await readTask(request, seeded.taskId);
      const seam = detail.validation.seam;
      expect(seam, "四方连续应有接缝结论").not.toBeNull();
      // 折过的成品图首末列逐像素相同、落差恒为 0；能量到 ≥ 1.3 只可能来自折边前的原始输出。
      expect(seam!.ratio).toBeGreaterThanOrEqual(1.3);
      expect(seam!.passed).toBe(false);
      expect(seam!.display).toBe(
        `原始输出接缝落差 ${seam!.ratio.toFixed(2)} · 阈值 1.3 · 未通过`,
      );
      // 这个库里没有视觉网关：五项自检停在未判定（AC-05-8），但接缝落差照算，
      // 所以任务停在待校验、不允许「通过并完成」。接缝项跟着未通过由集成用例覆盖。
      expect(detail.validation.checks.every((check) => check.passed === null)).toBe(true);
      expect(detail.validation.allPassed).toBe(false);
      expect(detail.task.status).toBe("review");

      await openDetailFromList(page, seeded.taskId, seeded.title);

      // 详情页把数值与结论都显示出来。
      await expect(page.getByTestId("seam-note")).toHaveText(seam!.display);
      await expect(page.getByTestId("seam-note")).toContainText("原始输出接缝落差");
      await expect(page.getByTestId("seam-note")).toContainText("未通过");

      // 阈值只是质量信号：成品图照样落盘，下载按钮照样可点。
      await expect(page.getByTestId("artifact-frame").locator("img")).toBeVisible();
      const download = page.getByTestId("artifact-download");
      await expect(download).toBeVisible();
      await expect(download).toHaveAttribute("href", /^\/api\/files\/artifacts\//);
      await page.screenshot({
        path: path.join(shots, "task-detail-seam-broken.png"),
        fullPage: true,
      });
    } finally {
      await dropSeededTask(request, seeded);
    }
  });

  test("AC-03-7 删除要二次确认：确认后列表里不再有这个任务", async ({ page, request }) => {
    await loginInBrowser(page);
    const created = await createSeamlessTask(request, "delete", "TPU");
    let deleted = false;
    try {
      await openDetailFromList(page, created.task.id, created.task.title);

      // 第一次点「删除」只弹确认，任务还在。
      await page.getByTestId("detail-action-delete").click();
      await expect(page.getByTestId("delete-confirm-text")).toHaveText(
        `「${created.task.title}」的成品图与配套文案会一并移除，不可恢复。`,
      );
      expect((await request.get(`/api/tasks/${created.task.id}`)).status(), "确认前任务还在").toBe(200);

      await page.getByTestId("delete-confirm-button").click();
      await expect(page).toHaveURL(/\/tasks$/);
      await expect(
        page.getByTestId("task-list").getByText(created.task.title),
        "列表里不应再有这个任务",
      ).toHaveCount(0);
      expect((await request.get(`/api/tasks/${created.task.id}`)).status(), "删除后接口应 404").toBe(404);

      deleted = true;
    } finally {
      // 删除成功时任务已经没了，只清素材；失败时把任务一起清掉。
      if (deleted) await request.delete(`/api/assets/${created.assetId}`);
      else await dropTask(request, created);
    }
  });

  test("AC-06-6 关掉自动生成后完成任务没有文案，详情页「生成文案」能补齐四块", async ({
    page,
    request,
  }) => {
    await loginInBrowser(page);
    const created = await createSeamlessTask(request, "manual-copy", "TPU");
    try {
      await setAutoCopy(request, false);

      // 还没完成的任务不给手动生成入口：后端 enqueueCopyDoc 要求任务已是 done，
      // 按钮出现在草稿/进行中/待校验上就只是个必然报错的入口。
      await openDetailFromList(page, created.task.id, created.task.title);
      await expect(page.getByTestId("generate-copy"), "未完成时不该有生成入口").toHaveCount(0);
      await expect(page.getByTestId("copy-panel")).toContainText("任务通过之后才能生成");

      expect(await runUntilSettled(request, created.task.id), "执行应跑完").toBe("done");
      const approved = await request.post(`/api/tasks/${created.task.id}/approve`, {
        data: { note: "" },
      });
      expect(approved.status(), "仍然通过").toBe(200);
      expect((await readTask(request, created.task.id)).task.status).toBe("done");

      // 开关关掉就不排生成队：给 worker 足够时间，清单里始终没有这条。
      await new Promise((resolve) => setTimeout(resolve, 3000));
      expect(await copyDocEntry(request, created.task.id), "关掉开关时不应生成文案").toBeNull();

      await openDetailFromList(page, created.task.id, created.task.title);
      await expect(page.getByTestId("copy-panel")).toContainText("关掉了自动生成");
      await expect(page.getByTestId("generate-copy"), "右栏要有手动生成的入口").toBeVisible();
      await page.screenshot({
        path: path.join(shots, "task-detail-copy-button.png"),
        fullPage: true,
      });

      await page.getByTestId("generate-copy").click();
      await expect(page.getByTestId("toast")).toContainText("已开始生成文案");
      await expect(page.getByTestId("copy-blocks")).toBeVisible({ timeout: 40000 });
      await expect(page.getByTestId("copy-panel")).toContainText("复制全部");
      await expect(page.getByTestId("generate-copy"), "文案出来之后按钮就该收起").toHaveCount(0);

      const entry = await copyDocEntry(request, created.task.id);
      expect(entry?.blocks.length, "手动生成的四块文案都在").toBe(4);
      await page.screenshot({
        path: path.join(shots, "task-detail-manual-copy.png"),
        fullPage: true,
      });
    } finally {
      await setAutoCopy(request, true);
      await dropTask(request, created);
    }
  });

  test("AC-2 任务 done 但文案生成失败：详情页显示失败原因与「重新生成」，点它重走 POST", async ({
    page,
    request,
  }) => {
    await loginInBrowser(page);
    const created = await createSeamlessTask(request, "copy-failed", "TPU");
    const failure = "文案网关的输出缺少这几块：productNames";
    try {
      // 断在「任务刚完成、自动文案已失败」那一刻：任务 done，copy_job 留了一条失败原因。
      await withDb(async (client) => {
        await client.query(`UPDATE "task" SET status = 'done', updated_at = now() WHERE id = $1`, [
          created.task.id,
        ]);
        await client.query(
          `INSERT INTO "copy_job" (task_id, status, error, requested_at, finished_at)
           VALUES ($1, 'failed', $2::jsonb, now(), now())`,
          [
            created.task.id,
            JSON.stringify({
              code: "COPY_GENERATE_FAILED",
              message: failure,
              at: new Date().toISOString(),
            }),
          ],
        );
      });

      await openDetailFromList(page, created.task.id, created.task.title);

      // 失败原因与下一步写出来，不再显示空态句（PRD MUST 6）。
      const panel = page.getByTestId("copy-panel");
      await expect(panel).toContainText(failure);
      await expect(page.getByTestId("copy-failed")).toBeVisible();
      await expect(panel).not.toContainText("还没有配套文案");
      const regenerate = page.getByTestId("generate-copy");
      await expect(regenerate, "失败后给重新生成入口").toHaveText("重新生成");

      // 点重新生成走现有 POST /api/tasks/[id]/copy-doc，worker 用 mock 文案补齐四块。
      await regenerate.click();
      await expect(page.getByTestId("toast")).toContainText("已开始生成文案");
      await expect(page.getByTestId("copy-blocks")).toBeVisible({ timeout: 40000 });
      await expect(page.getByTestId("generate-copy"), "文案出来之后按钮就该收起").toHaveCount(0);
      await expect(page.getByTestId("copy-panel")).toContainText("复制全部");
    } finally {
      await dropTask(request, created);
    }
  });

  test("AC-05-5 按建议重做后详情页跟上新一轮：进度条出现，成品图换成新一轮那张", async ({
    page,
    request,
  }) => {
    await loginInBrowser(page);
    const created = await createSeamlessTask(request, "rework", "TPU");
    try {
      expect(await runUntilSettled(request, created.task.id), "第一轮执行应跑完").toBe("done");
      const first = await latestRun(request, created.task.id);
      if (!first.artifact) throw new Error("第一轮应当有成品图");

      await openDetailFromList(page, created.task.id, created.task.title);
      const preview = page.getByTestId("artifact-frame").locator("img");
      await expect(preview).toHaveAttribute("src", `${first.artifact.url}?w=960`);

      await page.getByTestId("detail-action-rework").click();
      await page.getByLabel("明暗").check();
      await page.getByTestId("rework-submit").click();
      await expect(page.getByTestId("toast")).toContainText("已发起重做");

      // 面板要按新一轮重挂载：进行中的大进度条得出现（旧实现里客户端还捏着上一轮已落定的记录）。
      await expect(async () => {
        await expect(page.getByRole("progressbar", { name: "执行进度" })).toBeVisible({
          timeout: 500,
        });
      }).toPass({ timeout: 20000 });

      // 第二轮落定后成品图换成新一轮的：页面没有刷新，靠面板自己的轮询加服务端重渲染。
      await expect(async () => {
        const second = await latestRun(request, created.task.id);
        expect(second.attempt, "重做应当开出第二轮").toBe(2);
        expect(second.status, "第二轮应当落定").toBe("done");
      }).toPass({ timeout: 60000 });
      const second = await latestRun(request, created.task.id);
      if (!second.artifact) throw new Error("第二轮应当有成品图");
      expect(second.artifact.url, "新一轮不该覆盖旧的成品图").not.toBe(first.artifact.url);

      await expect(page.getByTestId("checks-panel")).toContainText("第 2 次执行", { timeout: 30000 });
      await expect(preview).toHaveAttribute("src", `${second.artifact.url}?w=960`, {
        timeout: 30000,
      });
    } finally {
      await dropTask(request, created);
    }
  });
});
