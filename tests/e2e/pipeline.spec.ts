import { expect, test, request as playwrightRequest, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import sharp from "sharp";
import { ensureAccount, loginInBrowser } from "./support/auth";
/**
 * 执行步端到端验收（PRD AC-04-1 / AC-04-2 / AC-04-4 / AC-04-5 / AC-04-7）。
 *
 * 任务用服务层夹具直建：`pg` 直连测试库插素材与任务，再走真实接口发起执行。
 * 不经过向导页面——向导第 1、2 步归 MKACG-1070，本节点验收的是执行链路本身，
 * 这样两条分支不会因为对方还没合入而互相挡住。
 *
 * 出图走 mock 适配器（`playwright.config.ts` 给 webServer 显式传 `GENERATION_ADAPTER=mock`）。
 * mock 出图只花几毫秒，抓不到中间态，所以素材与参数之外用一个脚本标记让每次出图先等一会儿
 * （`mock:delay-image-ms-<n>`，标记只能出现在提示词里，而提示词里唯一来自用户的是材质）。
 */

const BASE_URL = `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 3100)}`;
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? "./data/uploads");

/** 四段顺序与名称（docs/prd/04-pipeline.md「每段做什么」，AC-04-1 要求逐字一致）。 */
const COMPOSE_STAGES = [
  { key: "read", name: "读取素材" },
  { key: "compose", name: "贴图合成" },
  { key: "selfcheck", name: "自检（接缝 · 光影）" },
  { key: "emit", name: "输出成品" },
];

const TERMINAL_STATUSES = new Set(["done", "failed"]);

interface RunStageBody {
  key: string;
  name: string;
  status: string;
  log: string | null;
  error: unknown;
}

interface RunBody {
  id: string;
  taskId: string;
  attempt: number;
  status: string;
  stages: RunStageBody[];
  progress: {
    done: number;
    total: number;
    percent: number;
    currentIndex: number | null;
    currentName: string | null;
    finished: boolean;
    failedIndex: number | null;
  };
  artifact: { id: string; url: string; mimeType: string; width: number; height: number } | null;
}

/** 每次连库做完就关：夹具只在建任务与读任务状态时用。 */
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

/**
/**
 * 夹具：一条 compose 任务 + 它要的整组素材。
 *
 * 贴图合成要「图案源图 + 场景底图」（`TASK_PURPOSE_SLOTS.compose`）：read 段按用途路径
 * 校验整组素材，少一份就当场失败，所以两个槽位都要有可解码的文件。
 * `material` 同时是给上游的参数与 mock 脚本标记的载体。
 */
async function seedComposeTask(material: string, outputSize = "1024x1024"): Promise<string> {
  const taskId = randomUUID();
  const slots = [
    { role: "motif", kind: "motif", name: "亚麻纹样", fileName: "e2e-motif.png", color: { r: 120, g: 90, b: 60 } },
    { role: "scene", kind: "scene", name: "原木桌面", fileName: "e2e-scene.png", color: { r: 190, g: 170, b: 140 } },
  ];

  const assets = await Promise.all(
    slots.map(async (slot) => {
      const assetId = randomUUID();
      const storageKey = `assets/e2e-${assetId}`;
      const target = path.resolve(UPLOAD_DIR, storageKey);
      await mkdir(path.dirname(target), { recursive: true });
      const bytes = await sharp({
        create: { width: 64, height: 64, channels: 3, background: slot.color },
      })
        .png()
        .toBuffer();
      await writeFile(target, bytes);
      return { ...slot, assetId, storageKey, bytes };
    }),
  );

  await withDb(async (client) => {
    await client.query(
      `INSERT INTO "task"
         (id, title, purpose, status, ratio, material, output_size, scene_style, unify_light, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
      [taskId, "亚麻桌布贴图", "compose", "draft", "4:3", material, outputSize, null, true],
    );

    for (const asset of assets) {
      await client.query(
        `INSERT INTO "asset" (id, name, kind, file_name, storage_key, mime_type, size)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          asset.assetId,
          asset.name,
          asset.kind,
          asset.fileName,
          asset.storageKey,
          "image/png",
          asset.bytes.byteLength,
        ],
      );
      await client.query(`INSERT INTO "task_asset" (task_id, role, asset_id) VALUES ($1, $2, $3)`, [
        taskId,
        asset.role,
        asset.assetId,
      ]);
    }
  });

  return taskId;
}

async function taskStatusOf(taskId: string): Promise<string | undefined> {
  return withDb(async (client) => {
    const { rows } = await client.query<{ status: string }>(
      `SELECT status FROM "task" WHERE id = $1`,
      [taskId],
    );
    return rows[0]?.status;
  });
}

/** 执行历史倒序，第一条就是刚发起的那一次。 */
async function latestRun(request: APIRequestContext, taskId: string): Promise<RunBody> {
  const response = await request.get(`/api/tasks/${taskId}/runs`);
  expect(response.status(), "读执行历史").toBe(200);
  const body = (await response.json()) as { data: { runs: RunBody[] } };
  expect(body.data.runs.length, "任务应当有执行记录").toBeGreaterThan(0);
  return body.data.runs[0]!;
}

/**
 * 轮询到执行结束，同时把中间快照留下来。
 * 「四阶段依次点亮」只能靠中间快照证明：只看结束态分不出「逐段推进」和「一次性全完成」。
 */
async function watchRun(
  request: APIRequestContext,
  taskId: string,
  options: { timeoutMs?: number } = {},
): Promise<{ run: RunBody; snapshots: RunBody[] }> {
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  const snapshots: RunBody[] = [];

  while (Date.now() < deadline) {
    const run = await latestRun(request, taskId);
    snapshots.push(run);
    if (TERMINAL_STATUSES.has(run.status)) return { run, snapshots };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error("执行没有在预期时间内结束");
}

test.beforeEach(async ({ request }) => {
  await ensureAccount(request);
});

test("AC-04-1 四阶段依次点亮，完成后任务进入待校验", async ({ request }) => {
  const taskId = await seedComposeTask("mock:delay-image-ms-400 亚麻");

  const start = await request.post(`/api/tasks/${taskId}/runs`);
  expect(start.status(), "发起执行").toBe(202);
  const started = (await start.json()) as { data: { run: RunBody } };
  // AC-3：接口返回时执行还在队列里跑，说明 worker 不在请求线程里执行。
  expect(TERMINAL_STATUSES.has(started.data.run.status)).toBe(false);

  const { run, snapshots } = await watchRun(request, taskId);

  // 中间态：有阶段已完成、后面的阶段还在等待，看到过就说明是逐段推进的。
  const partial = snapshots.find((item) => item.progress.done > 0 && item.progress.done < 4);
  expect(partial, "应当抓到只完成部分阶段的中间快照").toBeTruthy();
  const ordered = snapshots.find(
    (item) => item.stages[0]?.status === "done" && item.stages[3]?.status === "pending",
  );
  expect(ordered, "第 1 段完成时第 4 段应当仍是等待").toBeTruthy();

  expect(run.status).toBe("done");
  expect(run.stages.map((stage) => stage.key)).toEqual(COMPOSE_STAGES.map((stage) => stage.key));
  expect(run.stages.map((stage) => stage.name)).toEqual(COMPOSE_STAGES.map((stage) => stage.name));
  expect(run.stages.map((stage) => stage.status)).toEqual(["done", "done", "done", "done"]);
  // AC-04-5：进度可读，不只是一个颜色。
  expect(run.progress.done).toBe(4);
  expect(run.progress.total).toBe(4);
  expect(run.progress.percent).toBe(100);
  expect(run.progress.finished).toBe(true);

  // AC-04-7：成品图落 UPLOAD_DIR，经鉴权接口读得到。
  expect(run.artifact, "成功的执行应当有成品图").not.toBeNull();
  const image = await request.get(run.artifact!.url);
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toContain("image/png");
  expect((await image.body()).byteLength).toBeGreaterThan(0);

  // 任务状态由阶段派生（PRD MUST 5、MUST NOT 3）。
  expect(await taskStatusOf(taskId)).toBe("review");
});

test("AC-04-2 第 2 段失败后后续段不开始，任务进 failed", async ({ request }) => {
  const taskId = await seedComposeTask("mock:fail-image-all");

  const start = await request.post(`/api/tasks/${taskId}/runs`);
  expect(start.status()).toBe(202);

  const { run } = await watchRun(request, taskId);

  expect(run.status).toBe("failed");
  expect(run.stages.map((stage) => stage.status)).toEqual(["done", "failed", "pending", "pending"]);
  expect(run.progress.done).toBe(1);
  expect(run.progress.finished).toBe(false);
  expect(run.progress.failedIndex).toBe(1);

  // MUST 8：失败原因可读，最终用户看到的是中文说明而不是上游原始报文。
  const message = (run.stages[1]?.error as { message?: string } | null)?.message ?? "";
  expect(message).toContain("上游拒绝了这次生成");

  // MUST NOT 1：失败的执行没有成品图，不会拿旧图冒充。
  expect(run.artifact).toBeNull();

  expect(await taskStatusOf(taskId)).toBe("failed");
});

test("AC-04-4 重做会新建一条执行，上一次的阶段与成品仍在", async ({ request }) => {
  const taskId = await seedComposeTask("亚麻");

  expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
  const first = (await watchRun(request, taskId)).run;
  expect(first.status).toBe("done");

  expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
  const second = (await watchRun(request, taskId)).run;
  expect(second.status).toBe("done");
  expect(second.attempt).toBe(2);
  expect(second.id).not.toBe(first.id);

  const response = await request.get(`/api/tasks/${taskId}/runs`);
  const body = (await response.json()) as { data: { runs: RunBody[] } };
  expect(body.data.runs.map((run) => run.attempt)).toEqual([2, 1]);
  // 旧执行不被覆盖：阶段仍全部完成，成品图仍读得到。
  const kept = body.data.runs[1]!;
  expect(kept.stages.map((stage) => stage.status)).toEqual(["done", "done", "done", "done"]);
  expect(kept.artifact).not.toBeNull();
  expect((await request.get(kept.artifact!.url)).status()).toBe(200);
});

test("AC-04-7 未登录读不到成品图", async ({ request }) => {
  const taskId = await seedComposeTask("亚麻");
  expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
  const { run } = await watchRun(request, taskId);
  expect(run.artifact).not.toBeNull();

  const anonymous = await playwrightRequest.newContext({ baseURL: BASE_URL });
  try {
    const denied = await anonymous.get(run.artifact!.url);
    expect(denied.status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
});

test("AC-F03-3 8K 任务把上游 4096×3072 的结果上采样到 8192×6144 再落盘", async ({ request }) => {
  const taskId = await seedComposeTask("亚麻", "8K");

  const start = await request.post(`/api/tasks/${taskId}/runs`);
  expect(start.status(), "发起执行").toBe(202);
  const { run } = await watchRun(request, taskId, { timeoutMs: 60_000 });

  expect(run.status).toBe("done");
  expect(run.artifact, "成功的执行应当有成品图").not.toBeNull();
  expect(run.artifact!.mimeType).toBe("image/png");
  // mock 按上游上限出 4096×3072，成品落盘前放大到 8K 档位，落库的宽高记最终像素。
  expect([run.artifact!.width, run.artifact!.height]).toEqual([8192, 6144]);

  // 落盘的确实是这组像素：取回文件交给 sharp 解一遍。
  const image = await request.get(run.artifact!.url);
  expect(image.status()).toBe(200);
  expect(image.headers()["content-type"]).toContain("image/png");
  const meta = await sharp(await image.body()).metadata();
  expect([meta.width, meta.height]).toEqual([8192, 6144]);
});

test("AC-F03-4 2K 任务成品长边就是 2048，不做放大", async ({ request }) => {
  const taskId = await seedComposeTask("亚麻", "2K");

  const start = await request.post(`/api/tasks/${taskId}/runs`);
  expect(start.status(), "发起执行").toBe(202);
  const { run } = await watchRun(request, taskId);

  expect(run.status).toBe("done");
  expect(run.artifact, "成功的执行应当有成品图").not.toBeNull();
  expect([run.artifact!.width, run.artifact!.height]).toEqual([2048, 1536]);

  const image = await request.get(run.artifact!.url);
  const meta = await sharp(await image.body()).metadata();
  expect(Math.max(meta.width!, meta.height!)).toBe(2048);
});

test("MKACG-1086 AC-2 额度封顶的 429：向导与任务详情都显示额度文案，不指向请求参数", async ({
  page,
  request,
}) => {
  await loginInBrowser(page);
  const taskId = await seedComposeTask("mock:fail-image-quota");

  expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
  const { run } = await watchRun(request, taskId);
  expect(run.status).toBe("failed");

  const message = (run.stages[1]?.error as { message?: string } | null)?.message ?? "";
  expect(message).toContain("额度");
  for (const word of ["提示词", "尺寸", "画质"]) {
    expect(message).not.toContain(word);
  }

  // 向导第 3 步的失败态
  await page.goto(`/tasks/new?task=${taskId}`);
  const wizard = page.getByTestId("task-created");
  await expect(wizard).toBeVisible();
  // 失败原因单独断言：面板里另有「比例 / 尺寸」这类任务摘要，不能整块搜关键词。
  const wizardFailure = page.getByTestId("run-failure");
  await expect(wizardFailure).toContainText("额度");
  for (const word of ["提示词", "尺寸", "画质"]) {
    await expect(wizardFailure).not.toContainText(word);
  }

  // 任务详情的错误文案
  await page.goto(`/tasks/${taskId}`);
  const detailError = page.getByTestId("task-detail-error");
  await expect(detailError).toBeVisible();
  await expect(detailError).toContainText("额度");
  for (const word of ["提示词", "尺寸", "画质"]) {
    await expect(detailError).not.toContainText(word);
  }
});

test("MKACG-1086 AC-2 普通 429（限流）：向导与任务详情都说稍后重试", async ({ page, request }) => {
  await loginInBrowser(page);
  const taskId = await seedComposeTask("mock:fail-image-rate-limit");

  expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
  const { run } = await watchRun(request, taskId);
  expect(run.status).toBe("failed");

  const message = (run.stages[1]?.error as { message?: string } | null)?.message ?? "";
  expect(message).toContain("稍后重试");

  await page.goto(`/tasks/new?task=${taskId}`);
  await expect(page.getByTestId("task-created")).toContainText("稍后重试");

  await page.goto(`/tasks/${taskId}`);
  await expect(page.getByTestId("task-detail-error")).toContainText("稍后重试");
});
