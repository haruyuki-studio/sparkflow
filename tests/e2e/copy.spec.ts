import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { ensureAccount } from "./support/auth";

/**
 * 配套文案的接口端到端（docs/prd/06-copy.md MUST 1、MUST 3、MUST 4、MUST 6）。
 *
 * 走真实接口 + 真库，不经过文案页面（页面归 MKACG-1077）：本节点交付的是生成、
 * 读取与手动编辑三条路由，页面接上之前它们必须自己站得住。
 *
 * 任务用夹具直插测试库（`pg`），文案由 mock 文案客户端产出
 * （`playwright.config.ts` 给 webServer 传 `GENERATION_ADAPTER=mock`）。
 */
const SUFFIX = "文案接口验收";

/** 风险提示的三节：与 `src/modules/gateway/copy.ts` 的 `COPY_RISK_KEYS` 同序。 */
const RISK_KEYS = ["main", "detail", "sku"] as const;
type RiskKey = (typeof RISK_KEYS)[number];
const RISK_LABELS: Record<RiskKey, string> = {
  main: "主图风险",
  detail: "详情图风险",
  sku: "锁定 SKU 规格图风险",
};

/** 风险提示这一块的原文：一行一节、行首是小标题，与 `copyBlockText` 的拼法一致。 */
function riskText(riskNotes: Record<RiskKey, string>): string {
  return RISK_KEYS.map((key) => `${RISK_LABELS[key]}：${riskNotes[key]}`).join("\n");
}

/** mock 客户端产出的那一份：`src/modules/copy/generator.ts` 的 `MOCK_COPY_DRAFT`，改动要同步改用例。 */
const MOCK_DOC = {
  productNames: ["云纹桌布", "奶油云纹布"],
  materialName: "仿棉麻",
  marketingDaily: "云纹落在桌面上，安静又耐看。",
  marketingPromo: "限时活动开抢，先到先得。",
  riskNotes: {
    main: "同一张主图只放一个规格，不可叠放多件。",
    detail: "尺寸、颜色与材质可能与实物存在合理误差，介意慎拍。",
    sku: "锁定 SKU 规格图仅限下单时选定，之后不随活动更换。",
  },
};

/** 等 worker 认领并跑完的上限：worker 轮询 1 秒一次，留足余量。 */
const WAIT_FOR_DOC_MS = 20_000;

interface CopyDocBody {
  taskId: string;
  productNames: string[];
  materialName: string;
  marketingDaily: string;
  marketingPromo: string;
  riskNotes: Record<RiskKey, string>;
}

interface CopyEntryBody {
  taskId: string;
  title: string;
  params: string[];
  thumbnailUrl: string | null;
  doc: CopyDocBody | null;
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

/** 夹具：一条只剩状态的任务。文案只依赖任务本身与参数，不需要素材。 */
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

async function cleanup(): Promise<void> {
  await withDb(async (client) => {
    // 文案与队列对任务都是级联删除，删任务就一并清掉了。
    await client.query("delete from task where title like $1", [`%${SUFFIX}%`]);
  });
}

async function entries(request: APIRequestContext): Promise<CopyEntryBody[]> {
  const response = await request.get("/api/copy-docs");
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { data: { entries: CopyEntryBody[] } };
  return body.data.entries;
}

/**
 * 点「生成文案」：接口只入队并返回 202，模型调用在 worker 里（AGENTS.md 硬性规则 7），
 * 之后轮询清单等文案出现。
 */
async function generate(request: APIRequestContext, taskId: string): Promise<CopyEntryBody> {
  const response = await request.post(`/api/tasks/${taskId}/copy-doc`);
  expect(response.status()).toBe(202);
  const body = (await response.json()) as { data: { job: { status: string } } };
  expect(body.data.job.status).toBe("pending");

  return waitForDoc(request, taskId);
}

async function waitForDoc(request: APIRequestContext, taskId: string): Promise<CopyEntryBody> {
  const deadline = Date.now() + WAIT_FOR_DOC_MS;
  let last: CopyEntryBody | undefined;
  while (Date.now() < deadline) {
    last = (await entries(request)).find((item) => item.taskId === taskId);
    if (last?.doc) return last;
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

test("生成四块文案后再读清单，四段原文按固定顺序排列（MUST 1、MUST 3）", async ({ request }) => {
  const taskId = await seedTask("done", "generated");

  const entry = await generate(request, taskId);

  // 四块齐全，且就是 mock 客户端那一份（逐字比对，防止链路把内容改掉）。
  expect(entry.doc).toEqual({ taskId, ...MOCK_DOC });

  // 「复制全部」的原文就是四段、段间一个空行，与卡片显示用的是同一份数据。
  const sections = entry.allText.split("\n\n");
  expect(sections).toEqual([
    MOCK_DOC.productNames.join("\n"),
    MOCK_DOC.materialName,
    `${MOCK_DOC.marketingDaily}\n${MOCK_DOC.marketingPromo}`,
    riskText(MOCK_DOC.riskNotes),
  ]);

  expect(entry.title).toBe(`任务 ${SUFFIX} generated`);
  expect(entry.params).toEqual(["比例 4:3", "材质 TPU", "尺寸 8K"]);
  expect(entry.blocks.map((block) => block.label)).toEqual([
    "商品名",
    "材质名",
    "营销文案",
    "风险提示",
  ]);
});

test("点生成只入队，模型调用留给 worker（AGENTS.md 硬性规则 7）", async ({ request }) => {
  const taskId = await seedTask("done", "queued");

  const response = await request.post(`/api/tasks/${taskId}/copy-doc`);
  expect(response.status()).toBe(202);

  // 入队是真的落了记录，之后由 worker 认领推进。
  const queued = await withDb(async (client) => {
    const result = await client.query<{ status: string }>(
      "select status from copy_job where task_id = $1",
      [taskId],
    );
    return result.rows[0]?.status ?? null;
  });
  expect(["pending", "running", null]).toContain(queued);

  const entry = await waitForDoc(request, taskId);
  expect(entry.doc).not.toBeNull();
});

test("再生成一次是覆盖同一份文案，清单里不会出现两条（MUST 1）", async ({ request }) => {
  const taskId = await seedTask("done", "regenerated");

  const first = await generate(request, taskId);
  const second = await generate(request, taskId);

  expect(second.taskId).toBe(first.taskId);
  const mine = (await entries(request)).filter((item) => item.taskId === taskId);
  expect(mine).toHaveLength(1);
});

test("手动编辑落在同一份文案上（MAY）", async ({ request }) => {
  const taskId = await seedTask("done", "edited");
  await generate(request, taskId);

  const response = await request.patch(`/api/copy-docs/${taskId}`, {
    data: {
      productNames: ["云纹桌布", "奶油云纹布"],
      materialName: "复合布",
      marketingDaily: "改过的日常版。",
      marketingPromo: "限时改过的活动版。",
      riskNotes: {
        main: "改过的主图风险。",
        detail: "改过的详情图风险。",
        sku: "改过的锁定 SKU 规格图风险。",
      },
    },
  });

  expect(response.status()).toBe(200);
  const body = (await response.json()) as { data: { doc: CopyDocBody } };
  expect(body.data.doc.materialName).toBe("复合布");

  const mine = (await entries(request)).find((item) => item.taskId === taskId);
  expect(mine?.doc?.marketingDaily).toBe("改过的日常版。");
  expect(mine?.allText).toContain("改过的主图风险。");
  expect(mine?.allText).toContain("改过的锁定 SKU 规格图风险。");
});

test("编辑时空掉一块会被挡下，库里还是原来那份（MUST 6）", async ({ request }) => {
  const taskId = await seedTask("done", "edited-invalid");
  const original = await generate(request, taskId);

  const response = await request.patch(`/api/copy-docs/${taskId}`, {
    data: {
      productNames: MOCK_DOC.productNames,
      materialName: MOCK_DOC.materialName,
      marketingDaily: "   ",
      marketingPromo: MOCK_DOC.marketingPromo,
      riskNotes: MOCK_DOC.riskNotes,
    },
  });

  expect(response.status()).toBe(400);
  const mine = (await entries(request)).find((item) => item.taskId === taskId);
  expect(mine?.doc?.marketingDaily).toBe(original.doc?.marketingDaily);

  // 风险提示少写一节同样被挡下，库里还是原来那份（AC-F07-4）。
  const riskResponse = await request.patch(`/api/copy-docs/${taskId}`, {
    data: {
      productNames: MOCK_DOC.productNames,
      materialName: MOCK_DOC.materialName,
      marketingDaily: MOCK_DOC.marketingDaily,
      marketingPromo: MOCK_DOC.marketingPromo,
      riskNotes: { ...MOCK_DOC.riskNotes, sku: "   " },
    },
  });

  expect(riskResponse.status()).toBe(400);
  const after = (await entries(request)).find((item) => item.taskId === taskId);
  expect(after?.doc?.riskNotes.sku).toBe(original.doc?.riskNotes.sku);
});

test("任务没完成时不入队，清单里也不出现这条（MUST 4）", async ({ request }) => {
  const taskId = await seedTask("running", "not-done");

  const response = await request.post(`/api/tasks/${taskId}/copy-doc`);

  expect(response.status()).toBe(400);
  const body = (await response.json()) as { error: { message: string } };
  expect(body.error.message).toContain("还没有完成");

  const list = await entries(request);
  expect(list.some((item) => item.taskId === taskId)).toBe(false);
});
