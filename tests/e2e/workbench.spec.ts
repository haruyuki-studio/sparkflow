import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import path from "node:path";
import pg from "pg";

import { ensureAccount, loginInBrowser } from "./support/auth";

/**
 * 工作台今日概览与文案页（docs/prd/01-workbench.md、docs/prd/06-copy.md、
 * docs/design/workbench.md §7.1、§7.6）。
 *
 * 统计一律与库里实际条数比对，不写死数字：夹具之外的残留数据（别的用例留下的任务、
 * 素材）不该让这里变红，但「界面上写 2、库里只有 1」必须被抓出来（MUST 1）。
 * 任务与素材用夹具直插测试库（`pg`），文案走真实接口由 mock 客户端产出
 * （`playwright.config.ts` 给 webServer 传 `GENERATION_ADAPTER=mock`）。
 */
const SUFFIX = "工作台验收";
const shots = path.join("test-results", "shots");

/** 等 worker 认领并跑完文案生成的上限：worker 轮询 1 秒一次，留足余量。 */
const WAIT_FOR_DOC_MS = 20_000;

interface CopyEntryBody {
  taskId: string;
  title: string;
  doc: { productNames: string[] } | null;
  job: { status: string; message: string | null } | null;
  blocks: { key: string; label: string; text: string }[];
  allText: string;
}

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

/** 夹具：一条只剩状态的任务。统计只数任务本身，不需要素材。 */
async function seedTask(status: string, tag: string): Promise<string> {
  const taskId = randomUUID();
  await withDb(async (client) => {
    await client.query(
      `insert into task (id, title, purpose, status, ratio, material, output_size, created_at, updated_at)
       values ($1, $2, 'compose', $3, '4:3', 'TPU', '8K', now(), now())`,
      [taskId, `任务 ${SUFFIX} ${tag}`, status],
    );
  });
  return taskId;
}

/** 夹具：一条素材记录。工作台的「素材」统计数的是素材库里的条数。 */
async function seedAsset(tag: string): Promise<string> {
  const assetId = randomUUID();
  await withDb(async (client) => {
    await client.query(
      `insert into asset (id, name, kind, file_name, storage_key, mime_type, size, created_at)
       values ($1, $2, 'motif', $3, $4, 'image/png', 1024, now())`,
      [assetId, `素材 ${SUFFIX} ${tag}`, `${assetId}.png`, `fixtures/${assetId}.png`],
    );
  });
  return assetId;
}

async function cleanup(): Promise<void> {
  await withDb(async (client) => {
    // 文案与队列、任务与素材关联对任务都是级联删除，删任务就一并清掉了。
    await client.query("delete from task where title like $1", [`%${SUFFIX}%`]);
    await client.query("delete from asset where name like $1", [`%${SUFFIX}%`]);
  });
}

async function countOf(sql: string): Promise<number> {
  return withDb(async (client) => {
    const result = await client.query<{ count: string }>(sql);
    return Number(result.rows[0].count);
  });
}

async function entries(request: APIRequestContext): Promise<CopyEntryBody[]> {
  const response = await request.get("/api/copy-docs");
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { data: { entries: CopyEntryBody[] } };
  return body.data.entries;
}

/** 点「生成文案」：接口只入队并返回 202，模型调用在 worker 里，之后轮询清单等文案出现。 */
async function generate(request: APIRequestContext, taskId: string): Promise<void> {
  const response = await request.post(`/api/tasks/${taskId}/copy-doc`);
  expect(response.status()).toBe(202);

  const deadline = Date.now() + WAIT_FOR_DOC_MS;
  let last: CopyEntryBody | undefined;
  while (Date.now() < deadline) {
    last = (await entries(request)).find((item) => item.taskId === taskId);
    if (last?.doc) return;
    if (last?.job?.status === "failed") {
      throw new Error(`文案生成失败：${last.job.message ?? "没有给出原因"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`等了 ${WAIT_FOR_DOC_MS} 毫秒文案仍未生成，最后状态 ${last?.job?.status ?? "没有记录"}`);
}

test.beforeEach(async ({ request }) => {
  await cleanup();
  await ensureAccount(request);
});

test.afterEach(cleanup);

test("AC-1-1 工作台四项统计与库里实际条数一致", async ({ page, request }) => {
  // 三种状态各造几条，再加一条素材：任何一项数错都会与库里的数对不上。
  await seedTask("review", "待校验甲");
  await seedTask("review", "待校验乙");
  await seedTask("running", "进行中");
  await seedTask("done", "已完成");
  await seedAsset("甲");

  const expected = {
    review: await countOf("select count(*) from task where status = 'review'"),
    running: await countOf("select count(*) from task where status = 'running'"),
    done: await countOf("select count(*) from task where status = 'done'"),
    assets: await countOf("select count(*) from asset"),
  };

  await loginInBrowser(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workbench");
  await page.screenshot({ path: path.join(shots, "workbench-1440.png"), fullPage: true });

  for (const key of ["review", "running", "done", "assets"] as const) {
    await expect(page.getByTestId(`stat-value-${key}`)).toHaveText(String(expected[key]));
  }

  // 列表与统计同口径：待校验列里能点到的行数与徽标数字一致（MUST 1）。
  await expect(page.getByTestId("review-row")).toHaveCount(expected.review);
  await expect(page.getByTestId("running-row")).toHaveCount(expected.running);

  // 提醒条是固定渲染的 warning 提示条（`docs/prd/01-workbench.md`「大促提醒提示条」）。
  await expect(page.getByTestId("workbench-promo")).toBeVisible();

  // 页面与接口同源（`docs/prd/01-workbench.md`「数据与接口」），同一时刻统计必须相等。
  await ensureAccount(request);
  const response = await request.get("/api/workbench");
  expect(response.status()).toBe(200);
  const payload = (await response.json()) as {
    data: { stats: { key: string; value: number }[]; promoNotice: boolean };
  };
  expect(Object.fromEntries(payload.data.stats.map((stat) => [stat.key, stat.value]))).toEqual(
    expected,
  );
  expect(payload.data.promoNotice).toBe(true);
});

test("AC-1-2 用途快捷卡进入向导并预选该用途", async ({ page }) => {
  await loginInBrowser(page);
  await page.goto("/workbench");

  await page.getByTestId("quick-card-seamless").click();
  await expect(page).toHaveURL(/\/tasks\/new\?purpose=seamless$/);

  // 向导第一步的用途卡里「四方连续」是按下状态，说明选择被带进了向导（MUST 2）。
  await expect(
    page.locator('button[aria-pressed="true"]').filter({ hasText: "四方连续" }),
  ).toHaveCount(1);
});

test("AC-1-3 「全部文案 →」跳到文案页", async ({ page }) => {
  await loginInBrowser(page);
  await page.goto("/workbench");

  await page.getByTestId("recent-all").click();
  await expect(page).toHaveURL(/\/copy$/);
  await expect(page.getByRole("heading", { level: 1, name: "文案" })).toBeAttached();
});

test("AC-2-1 文案页空态：没有成品时只给一句提示并截图", async ({ page }) => {
  await loginInBrowser(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/copy");

  await expect(page.getByTestId("copy-page")).toBeVisible();
  await expect(
    page.getByText("还没有成品，完成一个任务后这里会出现配套文案"),
  ).toBeVisible();
  await expect(page.getByTestId("copy-entry")).toHaveCount(0);

  await page.screenshot({ path: path.join(shots, "copy-empty.png"), fullPage: true });
});

test("AC-2-2 文案页有数据：四块文案可复制，查看任务能进详情并截图", async ({ page, request }) => {
  const taskId = await seedTask("done", "有文案");
  await generate(request, taskId);

  await loginInBrowser(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/copy");

  const entry = page.getByTestId("copy-entry").filter({ hasText: `任务 ${SUFFIX} 有文案` });
  await expect(entry).toHaveCount(1);
  await expect(entry.getByTestId("copy-blocks")).toBeVisible();

  // 四块文案齐全，「复制全部」与它们是同一份数据（MUST 3）。
  for (const key of ["productNames", "materialName", "marketing", "riskNote"]) {
    await expect(entry.getByTestId(`copy-block-text-${key}`)).not.toBeEmpty();
  }
  await expect(entry.getByTestId("copy-all-button")).toBeVisible();

  // 头部一行给「查看任务」，点进去是这条任务的详情。
  await expect(entry.getByTestId("copy-view-task")).toHaveAttribute("href", `/tasks/${taskId}`);

  await page.screenshot({ path: path.join(shots, "copy-filled.png"), fullPage: true });
});
