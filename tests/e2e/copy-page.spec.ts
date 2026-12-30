import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { loginInBrowser } from "./support/auth";
import { dropTasks, withDb } from "./support/acceptance";

/**
 * 需求验收矩阵 §3.1 的 C17 / C18 / C19 / C20 / C21（配套文案页）。
 *
 * 文案由 mock 客户端产出（`GENERATION_ADAPTER=mock`），四块规则来自
 * `src/modules/copy/constants.ts` 的 `COPY_BLOCK_RULES`：商品名两个备选（一四字一五字）、
 * 材质名三个字且不含禁用字、营销文案日常版在上活动版在下、风险提示一句写清边界。
 *
 * 断言分两层：界面上看到的文字，与「复制」真正塞进剪贴板的那段原文逐字比对。
 */

/** 剪贴板读写权限：没有它 `navigator.clipboard.readText()` 会直接抛错。 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const BLOCK_ORDER = ["productNames", "materialName", "marketing", "riskNote"] as const;
const BLOCK_LABELS = {
  productNames: "商品名",
  materialName: "材质名",
  marketing: "营销文案",
  riskNote: "风险提示",
} as const;
const PROMO_WORDS = /限时|先到先得|开抢|今日|仅剩|截单/;

/**
 * 风险提示的三节：与 `src/modules/gateway/copy.ts` 的 `COPY_RISK_KEYS` 同序。
 * 一节一行、行首是小标题，和 `copyBlockText` 的拼法一致。
 */
const RISK_KEYS = ["main", "detail", "sku"] as const;
type RiskKey = (typeof RISK_KEYS)[number];
const RISK_LABELS: Record<RiskKey, string> = {
  main: "主图风险",
  detail: "详情图风险",
  sku: "锁定 SKU 规格图风险",
};

function riskText(riskNotes: Record<RiskKey, string>): string {
  return RISK_KEYS.map((key) => `${RISK_LABELS[key]}：${riskNotes[key]}`).join("\n");
}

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
  doc: CopyDocBody | null;
  job: { status: string; message: string | null } | null;
  blocks: { key: string; label: string; text: string }[];
  allText: string;
}

interface Opened {
  title: string;
  doc: CopyDocBody;
  allText: string;
  panel: Locator;
}

/**
 * 一条已完成的任务：文案只在任务 `done` 之后才生成（`generateCopyDoc` 会拒掉其它状态），
 * 而「怎么跑成 done」由执行链路自己的用例负责，这里只需要一个已完成的任务当输入。
 */
async function seedDoneTask(suffix: string): Promise<string> {
  const taskId = randomUUID();
  const title = `任务 ${suffix}`;
  await withDb(async (client) => {
    await client.query(
      `insert into task (id, title, purpose, status, ratio, material, output_size, created_at, updated_at)
       values ($1, $2, 'compose', 'done', '4:3', 'TPU', '8K', now(), now())`,
      [taskId, title],
    );
  });
  return taskId;
}

async function listEntries(request: APIRequestContext): Promise<CopyEntryBody[]> {
  const response = await request.get("/api/copy-docs");
  expect(response.status(), "读文案清单").toBe(200);
  const body = (await response.json()) as { data: { entries: CopyEntryBody[] } };
  return body.data.entries;
}

/** 等文案出现：任务跑完时 `autoCopy` 可能已经生成过，没生成就显式入队一次。 */
async function ensureCopyDoc(request: APIRequestContext, taskId: string): Promise<CopyEntryBody> {
  const deadline = Date.now() + 20_000;
  let queued = false;

  while (Date.now() < deadline) {
    const entry = (await listEntries(request)).find((item) => item.taskId === taskId);
    if (entry?.doc) return entry;
    if (entry?.job && entry.job.status === "failed") {
      throw new Error("文案生成失败");
    }
    if (!entry && !queued) {
      const response = await request.post(`/api/tasks/${taskId}/copy-doc`);
      expect(response.status(), "入队生成文案").toBe(202);
      queued = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error("文案没有在预期时间内生成");
}

/** 造一条已完成的任务，拿到它的文案，再打开 `/copy` 定位到这一条。 */
async function openCopyEntry(page: Page, suffix: string): Promise<Opened> {
  const taskId = await seedDoneTask(suffix);
  const copyEntry = await ensureCopyDoc(page.request, taskId);
  expect(copyEntry.doc, "文案应当有内容").not.toBeNull();

  await page.goto("/copy");
  const panel = page.getByTestId("copy-entry").filter({ hasText: copyEntry.title });
  await expect(panel).toHaveCount(1);
  await expect(panel.getByTestId("copy-blocks")).toBeVisible();

  return { title: copyEntry.title, doc: copyEntry.doc!, allText: copyEntry.allText, panel };
}

async function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

/** 提示条会堆叠，按文案定位这一条，别用 `role="status"` 撞上先前那条。 */
function toast(page: Page, text: string): Locator {
  return page.getByTestId("toast").filter({ hasText: text });
}

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("C17 商品名两个备选各占一行，恰为一个四字一个五字", async ({ page }) => {
  const suffix = `C17-${Date.now()}`;

  try {
    const opened = await openCopyEntry(page, suffix);

    const text = await opened.panel.getByTestId("copy-block-text-productNames").innerText();
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(lines, "商品名应当是两个备选、各占一行").toHaveLength(2);
    expect(lines).toEqual(opened.doc.productNames);

    const lengths = lines.map((line) => [...line].length).sort((left, right) => left - right);
    expect(lengths, "两个备选一个四字一个五字").toEqual([4, 5]);
  } finally {
    await dropTasks(page.request, suffix);
  }
});

test("C18 材质名恰好三个字且不含禁用字", async ({ page }) => {
  const suffix = `C18-${Date.now()}`;

  try {
    const opened = await openCopyEntry(page, suffix);

    const text = (
      await opened.panel.getByTestId("copy-block-text-materialName").innerText()
    ).trim();
    expect(text).toBe(opened.doc.materialName);
    expect([...text], "材质名恰好三个字").toHaveLength(3);
    expect(text, "材质名不含「皮 / 革 / 膜 / 硅」").not.toMatch(/[皮革膜硅]/);
  } finally {
    await dropTasks(page.request, suffix);
  }
});

test("C19 营销文案日常版在上、活动版在下，活动版带限时卖点", async ({ page }) => {
  const suffix = `C19-${Date.now()}`;

  try {
    const opened = await openCopyEntry(page, suffix);

    const text = await opened.panel.getByTestId("copy-block-text-marketing").innerText();
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(lines, "营销文案两行：日常版在上、活动版在下").toHaveLength(2);
    expect(lines[0]).toBe(opened.doc.marketingDaily);
    expect(lines[1]).toBe(opened.doc.marketingPromo);
    expect(lines[1], "活动版应当带限时卖点").toMatch(PROMO_WORDS);
  } finally {
    await dropTasks(page.request, suffix);
  }
});

test("C20 风险提示写清使用与售卖边界，单块复制成功并给出提示", async ({ page }) => {
  const suffix = `C20-${Date.now()}`;

  try {
    const opened = await openCopyEntry(page, suffix);

    const block = opened.panel.getByTestId("copy-block-riskNote");
    await expect(block).toBeVisible();

    // 三节各占一行、行首是小标题：主图、详情图、锁定 SKU 规格图。
    for (const key of RISK_KEYS) {
      const section = block.getByTestId(`copy-block-section-${key}`);
      await expect(section).toBeVisible();
      expect(
        (await section.innerText()).trim(),
        `风险提示的「${RISK_LABELS[key]}」不能是空节`,
      ).toBe(`${RISK_LABELS[key]}：${opened.doc.riskNotes[key]}`);
    }

    const text = (await block.getByTestId("copy-block-text-riskNote").innerText()).trim();
    expect(text, "风险提示的原文由三节按行拼成").toBe(riskText(opened.doc.riskNotes));
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(lines, "风险提示三节各占一行，不多不少").toHaveLength(RISK_KEYS.length);

    // 「边界」= 既说清什么可以，也说清什么不可以。
    expect(text, "风险提示要写出不可为的边界").toMatch(/不可|不得|禁止|仅限/);
    expect(text, "风险提示要写出可为的范围").toMatch(/可/);

    await block.getByTestId("copy-block-button-riskNote").click();
    await expect(toast(page, "风险提示已复制")).toBeVisible();
    expect(await readClipboard(page)).toBe(text);
  } finally {
    await dropTasks(page.request, suffix);
  }
});

test("C21 逐块复制与「复制全部」逐字一致，四段段间恰好一个空行、顺序固定", async ({ page }) => {
  const suffix = `C21-${Date.now()}`;

  try {
    const opened = await openCopyEntry(page, suffix);

    // 逐块复制：剪贴板里就是那一块的原文。
    for (const key of BLOCK_ORDER) {
      const block = opened.panel.getByTestId(`copy-block-${key}`);
      await block.getByTestId(`copy-block-button-${key}`).click();
      await expect(toast(page, `${BLOCK_LABELS[key]}已复制`)).toBeVisible();
      const shown = (await block.getByTestId(`copy-block-text-${key}`).innerText()).trim();
      expect(await readClipboard(page), `复制${BLOCK_LABELS[key]}`).toBe(shown);
    }

    // 复制全部：四段按固定顺序、段间一个空行。
    await opened.panel.getByTestId("copy-all-button").click();
    await expect(toast(page, "全部文案已复制")).toBeVisible();
    const all = await readClipboard(page);
    expect(all, "「复制全部」的原文与接口给的一致").toBe(opened.allText);

    const sections = all.split("\n\n");
    expect(sections, "四段、段间恰好一个空行").toHaveLength(4);
    expect(all.includes("\n\n\n"), "段间不能出现两个空行").toBe(false);
    expect(sections[0]).toBe(opened.doc.productNames.join("\n"));
    expect(sections[1]).toBe(opened.doc.materialName);
    expect(sections[2]).toBe(`${opened.doc.marketingDaily}\n${opened.doc.marketingPromo}`);
    expect(sections[3]).toBe(riskText(opened.doc.riskNotes));
  } finally {
    await dropTasks(page.request, suffix);
  }
});
