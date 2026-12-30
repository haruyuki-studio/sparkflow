import { expect, test, type Locator, type Page } from "@playwright/test";
import { loginInBrowser } from "./support/auth";
import {
  createTask,
  dropTasks,
  startRun,
  waitSettled,
  type Purpose,
} from "./support/acceptance";

/**
 * 提示词回显的端到端验收（`docs/acceptance/test-cases.md` 的 F-05，MKACG-1095）。
 *
 * 本文件锁两件事：
 * 1. 跑过一次执行后，任务详情页的提示词面板列出四段名称、每段一段文字，
 *    逐字等于接口 `/api/tasks/[id]/prompt` 给的那一份（提示词来自执行记录，不是重新拼的）。
 * 2. 一句都没跑过的草稿任务，面板照样显示按当前参数拼出来的提示词，「复制」能用，
 *    复制到剪贴板的就是面板上看到的那段原文。
 *
 * 任务走真实接口造（素材走 `POST /api/assets`，任务走 `POST /api/tasks`），
 * 提示词由 mock 出图链路照常生成；断言只看提示词这条链路，不比对像素。
 */

/** 剪贴板读写权限：没有它 `navigator.clipboard.readText()` 会直接抛错。 */
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const PURPOSE: Purpose = "scene";

/** 生成场景的主段是 `scene`，面板上它排在最前（`PROMPT_PRIMARY_STAGE_KEYS`）。 */
const PANEL_ORDER = ["scene", "read", "enlight", "emit"] as const;
const PANEL_NAMES = ["生成场景", "读取素材", "统一光影", "输出成品"];

interface PromptsBody {
  runId: string | null;
  attempt: number | null;
  stages: { key: string; name: string; prompt: string }[];
}

async function readPrompts(page: Page, taskId: string): Promise<PromptsBody> {
  const response = await page.request.get(`/api/tasks/${taskId}/prompt`);
  expect(response.status(), "读提示词接口").toBe(200);
  return ((await response.json()) as { data: PromptsBody }).data;
}

function panelOf(page: Page): Locator {
  return page.getByTestId("prompt-panel");
}

async function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

/** 提示条会堆叠，按文案定位这一条。 */
function toast(page: Page, text: string): Locator {
  return page.getByTestId("toast").filter({ hasText: text });
}

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("AC-F05-4 执行过后详情页的提示词面板列出四段名称与成品规格", async ({ page }) => {
  const suffix = `F05-4-${Date.now()}`;
  const { task, assets } = await createTask(page.request, {
    purpose: PURPOSE,
    suffix,
    sceneStyle: "奶油原木",
  });

  try {
    startRun(page.request, task.id);
    await waitSettled(page.request, task.id);

    const prompts = await readPrompts(page, task.id);
    expect(prompts.runId, "跑过一次之后提示词来自执行记录").not.toBeNull();
    expect(prompts.attempt).toBe(1);
    expect(prompts.stages, "四段提示词都在").toHaveLength(4);
    expect(prompts.stages.every((stage) => stage.prompt.includes("成品规格："))).toBe(true);

    await page.goto(`/tasks/${task.id}`);
    const panel = panelOf(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("prompt-stage-name")).toHaveText(PANEL_NAMES);
    await expect(panel).toContainText("成品规格：");

    // 面板逐字显示接口给的那一份：提示词是执行里落的那段文字，不是页面另拼的。
    for (const key of PANEL_ORDER) {
      const shown = (await panel.getByTestId(`prompt-text-${key}`).innerText()).trim();
      const expected = prompts.stages.find((stage) => stage.key === key);
      expect(expected, `接口里应当有 ${key} 这一段`).toBeTruthy();
      expect(shown).toBe(expected!.prompt.trim());
    }

    // 生成场景的主段排在最前，其余仍按计划顺序。
    expect(await panel.getByTestId("prompt-stage-name").allInnerTexts()).toEqual(PANEL_NAMES);
    await expect(panel.getByTestId("prompt-copy-button-scene")).toBeEnabled();
  } finally {
    await dropTasks(page.request, suffix, assets);
  }
});

test("AC-F05-5 草稿任务的提示词按当前参数现拼，「复制」写进剪贴板", async ({ page }) => {
  const suffix = `F05-5-${Date.now()}`;
  const { task, assets } = await createTask(page.request, {
    purpose: PURPOSE,
    suffix,
    ratio: "3:4",
    material: "棉麻",
    outputSize: "2K",
    sceneStyle: "奶油原木",
  });

  try {
    expect(task.status, "刚建好的任务是草稿，还没有执行").toBe("draft");

    const prompts = await readPrompts(page, task.id);
    expect(prompts.runId).toBeNull();
    expect(prompts.attempt).toBeNull();
    expect(prompts.stages).toHaveLength(4);

    await page.goto(`/tasks/${task.id}`);
    const panel = panelOf(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("prompt-stage-name")).toHaveText(PANEL_NAMES);

    const shown = (await panel.getByTestId("prompt-text-scene").innerText()).trim();
    // 现拼的提示词带的是任务当前的参数，不是某个默认值。
    expect(shown).toContain("成品规格：比例 3:4，1536x2048 像素，材质质感 棉麻");
    expect(shown).toContain("场景风格：奶油原木");

    await panel.getByTestId("prompt-copy-button-scene").click();
    await expect(toast(page, "生成场景提示词已复制")).toBeVisible();
    expect((await readClipboard(page)).trim()).toBe(shown);
  } finally {
    await dropTasks(page.request, suffix, assets);
  }
});
