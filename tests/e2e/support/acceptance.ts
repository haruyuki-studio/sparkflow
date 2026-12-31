import { expect, type APIRequestContext, type Page } from "@playwright/test";
import pg from "pg";

/**
 * 需求验收矩阵（`docs/acceptance/test-cases.md` §3.1）里 C 编号用例的共用夹具。
 *
 * 只做三件事：造素材与任务、等执行落定、把用例自己造的数据清干净。断言留在各个 spec 里，
 * 这样一份夹具不会把「期望」藏起来，读用例的人一眼能看见它到底在验什么。
 */

export const KIND_LABELS = {
  motif: "图案源图",
  scene: "场景底图",
  white: "白底底图",
} as const;

export type AssetKind = keyof typeof KIND_LABELS;

export const PURPOSE_LABELS = {
  compose: "贴图合成",
  white: "白底处理",
  seamless: "四方连续",
  scene: "生成场景",
} as const;

export type Purpose = keyof typeof PURPOSE_LABELS;

/** 用途要哪几格素材（`TASK_PURPOSE_SLOTS`）：槽位名与素材类型同名。 */
export const SLOT_KINDS: Record<Purpose, readonly AssetKind[]> = {
  compose: ["motif", "scene"],
  white: ["white"],
  seamless: ["motif"],
  scene: ["motif"],
};

/** 四段的顺序与名称（`docs/prd/04-pipeline.md`；AC-04-1 要求逐字一致）。 */
export const STAGE_PLANS: Record<Purpose, readonly string[]> = {
  compose: ["读取素材", "贴图合成", "自检（接缝 · 光影）", "输出成品"],
  white: ["读取素材", "抹除印花与杂物", "保留织物肌理", "输出成品"],
  seamless: ["读取素材", "生成四方连续", "接缝自检", "输出成品"],
  scene: ["读取素材", "生成场景", "统一光影", "输出成品"],
};

/** 1×1 的 PNG：只要能过魔数判定并渲染成一块颜色即可，用例不比对素材像素。 */
export const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const TERMINAL_STATUSES = new Set(["done", "failed"]);

export interface UploadedAsset {
  id: string;
  name: string;
  imageUrl: string;
}

export interface TaskBody {
  id: string;
  title: string;
  purpose: string;
  purposeLabel: string;
  status: string;
  statusLabel: string;
  ratio: string | null;
  material: string | null;
  outputSize: string | null;
  sceneStyle: string | null;
  unifyLight: boolean | null;
  assets: { role: string; name: string; imageUrl: string | null }[];
}

export interface RunStageBody {
  key: string;
  name: string;
  status: string;
  log: string | null;
  error: unknown;
}

export interface RunBody {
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

export interface TaskDetailBody {
  task: TaskBody;
  validation: unknown;
  run: RunBody | null;
  copy: unknown;
}

function connectionString(): string {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("e2e 需要 DATABASE_URL");
  return value;
}

/** 每次连库做完就关：夹具只在建数据与读状态时用。 */
export async function withDb<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export async function withPool<T>(run: (pool: pg.Pool) => Promise<T>): Promise<T> {
  const pool = new pg.Pool({ connectionString: connectionString() });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

/** 上传一张真图当素材：任务卡缩略图要真的能取到图，插一行没有文件的行会让链路看着通、实际全是空框。 */
export async function uploadAsset(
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

/** 按后缀清掉用例造的任务，再删素材（`task_asset` 随任务级联删除，顺序不能反）。 */
export async function dropTasks(
  request: APIRequestContext,
  suffix: string,
  assets: readonly UploadedAsset[] = [],
): Promise<void> {
  await withPool(async (pool) => {
    await pool.query(`DELETE FROM "task" WHERE "title" LIKE $1`, [`%${suffix}%`]);
  });
  for (const asset of assets) {
    const response = await request.delete(`/api/assets/${asset.id}`);
    expect([200, 404], `清理素材 ${asset.name}`).toContain(response.status());
  }
}

export async function readTask(
  request: APIRequestContext,
  taskId: string,
): Promise<TaskDetailBody> {
  const response = await request.get(`/api/tasks/${taskId}`);
  expect(response.status(), "读任务详情").toBe(200);
  return ((await response.json()) as { data: TaskDetailBody }).data;
}

/** 执行历史倒序，第一条就是最近这一次。 */
export async function latestRun(
  request: APIRequestContext,
  taskId: string,
): Promise<RunBody | null> {
  const response = await request.get(`/api/tasks/${taskId}/runs`);
  expect(response.status(), "读执行历史").toBe(200);
  const body = (await response.json()) as { data: { runs: RunBody[] } };
  return body.data.runs[0] ?? null;
}

export async function startRun(request: APIRequestContext, taskId: string): Promise<RunBody> {
  const response = await request.post(`/api/tasks/${taskId}/runs`);
  expect(response.status(), "发起执行").toBe(202);
  return ((await response.json()) as { data: { run: RunBody } }).data.run;
}

/**
 * 轮询到执行结束，同时把每次轮询到的执行状态收进 `snapshots`。
 *
 * 快照是尽力而为：mock 一次执行只要一两秒，抓不抓得到中间态取决于轮询时机，
 * 所以只有 `pipeline.spec.ts` 用它做「推进过程」的辅助判断，验收矩阵的用例只看落定态。
 */
export async function watchRun(
  request: APIRequestContext,
  taskId: string,
  options: { timeoutMs?: number } = {},
): Promise<{ run: RunBody; snapshots: RunBody[] }> {
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  const snapshots: RunBody[] = [];

  while (Date.now() < deadline) {
    const run = await latestRun(request, taskId);
    if (!run) throw new Error("任务没有执行记录");
    snapshots.push(run);
    if (TERMINAL_STATUSES.has(run.status)) return { run, snapshots };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error("执行没有在预期时间内结束");
}

/** 等执行落定并返回任务详情：自检有没有全通过交给自检决定，用例不去猜是哪一种。 */
export async function waitSettled(
  request: APIRequestContext,
  taskId: string,
): Promise<TaskDetailBody> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const detail = await readTask(request, taskId);
    if (!["draft", "running"].includes(detail.task.status)) return detail;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`任务 ${taskId} 的执行没在 60 秒内落定`);
}

export interface CreateTaskOptions {
  purpose: Purpose;
  suffix: string;
  ratio?: string;
  material?: string;
  outputSize?: string;
  sceneStyle?: string;
  unifyLight?: boolean;
  /** 复用已上传的素材：同一组素材建两条任务时，提示词里只有参数不同。 */
  assets?: UploadedAsset[];
}

/**
 * 走真实接口建一条任务（`POST /api/tasks`），素材按用途的槽位补齐。
 *
 * 参数组合的矩阵用这条路：向导一次只提交一组参数，逐组走界面只会让用例变慢，
 * 而「参数怎么落库、详情怎么回读」这件事在接口与详情页上是同一条链路。
 */
export async function createTask(
  request: APIRequestContext,
  options: CreateTaskOptions,
): Promise<{ task: TaskBody; assets: UploadedAsset[] }> {
  const assets =
    options.assets ??
    (await Promise.all(
      SLOT_KINDS[options.purpose].map((kind) => uploadAsset(request, options.suffix, kind)),
    ));

  const response = await request.post("/api/tasks", {
    data: {
      purpose: options.purpose,
      assetIds: SLOT_KINDS[options.purpose].map((kind, index) => ({
        role: kind,
        assetId: assets[index]!.id,
      })),
      ratio: options.ratio ?? "4:3",
      material: options.material ?? "TPU",
      outputSize: options.outputSize ?? "8K",
      ...(options.sceneStyle ? { sceneStyle: options.sceneStyle } : {}),
      unifyLight: options.unifyLight ?? true,
    },
  });
  expect(response.status(), "建任务").toBe(201);

  const body = (await response.json()) as { data: { task: TaskBody } };
  return { task: body.data.task, assets };
}

/** 详情页参数面板里某一项的值（`dt` 与 `dd` 成对，按标签取）。 */
export async function paramOf(page: Page, label: string): Promise<string> {
  const panel = page.getByTestId("param-panel");
  const term = panel.locator("dt", { hasText: label }).first();
  const value = term.locator("xpath=following-sibling::dd").first();
  return (await value.innerText()).trim();
}

/** 向导第 1 步：选用途与素材（用途卡限定在 `purpose-options` 这一组里找）。 */
export async function choosePurpose(page: Page, label: string): Promise<void> {
  const card = page.getByTestId("purpose-options").getByRole("button", { name: label });
  await card.click();
  await expect(card).toHaveAttribute("aria-pressed", "true");
}

/** 向导第 1 步：点槽位卡打开选择弹窗，勾好素材后按「确定」写回槽位。 */
export async function pickAsset(
  page: Page,
  role: AssetKind,
  names: string | readonly string[],
): Promise<void> {
  const list = typeof names === "string" ? [names] : names;
  const label = KIND_LABELS[role];
  await page.getByTestId(`slot-${role}`).click();
  const dialog = page.getByRole("dialog", { name: `选择${label}` });
  await expect(dialog).toBeVisible();
  for (const name of list) {
    const option = dialog.getByRole("button", { name, exact: true });
    await option.click();
    await expect(option).toHaveAttribute("aria-pressed", "true");
  }
  await dialog.getByRole("button", { name: /^确定(选这 \d+ 张)?$/ }).click();
  await expect(dialog).toHaveCount(0);
}

/** 第 2 步的参数 chip：名字唯一（8K / 4:3 / 棉麻 …），按无障碍名点即可。 */
export async function pickParam(page: Page, value: string): Promise<void> {
  const chip = page.getByRole("button", { name: value, exact: true });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
}

/**
 * 从向导第 1 步走到第 3 步并返回新任务 id。
 *
 * 素材先按用途补齐并上传，再逐格点选；提交后第 3 步挂上执行节点，当场发起执行
 * （`docs/design/workbench.md` §7.5），所以调用方拿到的任务已经在跑。
 */
export async function runWizard(
  page: Page,
  options: {
    purpose: Purpose;
    suffix: string;
    ratio?: string;
    material?: string;
    outputSize?: string;
    sceneStyle?: string;
    unifyLight?: boolean;
  },
): Promise<{ taskId: string; assets: UploadedAsset[] }> {
  const kinds = SLOT_KINDS[options.purpose];
  const assets = await Promise.all(
    kinds.map((kind) => uploadAsset(page.request, options.suffix, kind)),
  );

  await page.goto("/tasks/new");
  await choosePurpose(page, PURPOSE_LABELS[options.purpose]);
  for (const [index, kind] of kinds.entries()) {
    await pickAsset(page, kind, assets[index]!.name);
  }
  await page.getByTestId("wizard-next").click();

  if (options.ratio) await pickParam(page, options.ratio);
  if (options.material) await pickParam(page, options.material);
  if (options.outputSize) await pickParam(page, options.outputSize);
  if (options.sceneStyle) await pickParam(page, options.sceneStyle);
  if (options.unifyLight !== undefined) {
    const toggle = page.getByRole("switch", { name: "多图统一光影" });
    if ((await toggle.getAttribute("aria-checked")) !== String(options.unifyLight)) {
      await toggle.click();
    }
    await expect(toggle).toHaveAttribute("aria-checked", String(options.unifyLight));
  }

  await page.getByTestId("wizard-submit").click();
  await expect(page).toHaveURL(/\/tasks\/new\?task=/);
  const taskId = new URL(page.url()).searchParams.get("task");
  expect(taskId, "保存成功后地址里应带上任务 id").toBeTruthy();

  return { taskId: taskId!, assets };
}
