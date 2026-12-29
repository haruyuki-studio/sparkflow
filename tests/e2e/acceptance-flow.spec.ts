import { expect, test } from "@playwright/test";
import { loginInBrowser } from "./support/auth";
import {
  PURPOSE_LABELS,
  STAGE_PLANS,
  choosePurpose,
  dropTasks,
  pickAsset,
  runWizard,
  uploadAsset,
  waitSettled,
  watchRun,
  type Purpose,
  type UploadedAsset,
} from "./support/acceptance";

/**
 * 需求验收矩阵 §3.1 的 C12 / C23（执行顺序与步骤跳转）。
 *
 * 「四段逐段点亮」在界面上只能看到最终四行都写着「完成」，所以顺序这件事由执行记录证明：
 * 每段的 `key` 与名称按用途固定（`PURPOSE_STAGE_KEYS`），跑完四段都完成、进度 4 / 4。
 */

const PURPOSES: Purpose[] = ["compose", "white", "seamless", "scene"];

/** 四段的 key 顺序（`PURPOSE_STAGE_KEYS`）：名称之外再核一遍链路本身。 */
const STAGE_KEYS: Record<Purpose, readonly string[]> = {
  compose: ["read", "compose", "selfcheck", "emit"],
  white: ["read", "weave", "fiber", "emit"],
  seamless: ["read", "tile", "seamcheck", "emit"],
  scene: ["read", "scene", "enlight", "emit"],
};

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("C12 四个用途各跑一次，四段名称按用途逐段推进，跑完进待校验", async ({ page }) => {
  const suffix = `C12-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    for (const purpose of PURPOSES) {
      // 执行面板只挂在向导第 3 步（`RunStep`），所以从向导提交、留在原地看四段。
      const { taskId, assets } = await runWizard(page, { purpose, suffix: `${suffix}-${purpose}` });
      uploaded.push(...assets);

      const stageList = page.locator("ol").filter({ hasText: STAGE_PLANS[purpose][0]! });
      await expect(stageList).toBeVisible();
      expect((await stageList.locator("li b").allInnerTexts()).map((text) => text.trim())).toEqual([
        ...STAGE_PLANS[purpose],
      ]);

      // 四段都点亮、进度写 4 / 4 段，任务随即进待校验。
      await expect(page.getByText(/4\s*\/\s*4\s*段/).first()).toBeVisible({ timeout: 30_000 });
      for (const stage of STAGE_PLANS[purpose]) {
        const row = stageList.locator("li").filter({ hasText: stage });
        await expect(row).toContainText("完成");
      }

      const { run } = await watchRun(page.request, taskId);
      expect(run.status, `${PURPOSE_LABELS[purpose]} 应当跑完`).toBe("done");
      expect(run.stages.map((stage) => stage.key)).toEqual(
        STAGE_KEYS[purpose] as unknown as string[],
      );
      expect(run.progress.total).toBe(4);
      expect(run.progress.done).toBe(4);
      expect(run.progress.percent).toBe(100);
      expect(run.progress.finished).toBe(true);

      const settled = await waitSettled(page.request, taskId);
      expect(settled.task.status).toBe("review");
      expect(settled.task.statusLabel).toBe("待校验");
    }
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C23 步骤不可跳，提交即执行，从参数步返回素材步选择仍在", async ({ page }) => {
  const suffix = `C23-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);

    await page.goto("/tasks/new");
    const next = page.getByTestId("wizard-next");

    // 素材步：没选用途时不能往下走。
    await expect(next).toBeDisabled();
    await expect(page.getByText("先选一个用途", { exact: true })).toBeVisible();

    // 只选用途、不选素材，仍然不能往下走。
    await choosePurpose(page, PURPOSE_LABELS.seamless);
    await expect(next).toBeDisabled();

    await pickAsset(page, motif.name);
    await expect(next).toBeEnabled();

    // 参数步：素材步的产物已经落到参数步，且素材步不再是当前步。
    await next.click();
    await expect(page.getByRole("button", { name: "4:3", exact: true })).toBeVisible();
    const stepBar = page.getByRole("list", { name: "五步流程" });
    await expect(stepBar.locator("[aria-current='step']")).toHaveText(/确认参数/);
    await expect(stepBar.locator("li").filter({ hasText: "素材与用途" })).not.toHaveAttribute(
      "aria-current",
      "step",
    );

    // 上一步回素材步：用途与素材都还在，还能再往下走。
    await page.getByRole("button", { name: "上一步" }).click();
    await expect(
      page.getByTestId("purpose-options").getByRole("button", { name: PURPOSE_LABELS.seamless }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: motif.name })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(next).toBeEnabled();

    // 再往下走并提交：提交即执行，地址带上任务 id。
    await next.click();
    await page.getByTestId("wizard-submit").click();
    await expect(page).toHaveURL(/\/tasks\/new\?task=/);
    const taskId = new URL(page.url()).searchParams.get("task")!;
    await expect(page.getByTestId("task-created")).toBeVisible();

    const settled = await waitSettled(page.request, taskId);
    expect(settled.task.purpose).toBe("seamless");
    expect(settled.run, "提交后应当自动发起执行").not.toBeNull();
    expect(settled.run!.status).toBe("done");

    // 校验与输出只在详情里有。
    await page.goto(`/tasks/${taskId}`);
    await expect(page.getByTestId("checks-panel")).toBeVisible();
    await expect(page.getByTestId("artifact-panel")).toBeVisible();
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});
