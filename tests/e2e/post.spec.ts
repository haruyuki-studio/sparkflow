import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { loginInBrowser } from "./support/auth";
import {
  createTask,
  dropTasks,
  startRun,
  watchRun,
  type UploadedAsset,
} from "./support/acceptance";

/**
 * F-02 后处理：成品图放大与统一尺寸（`docs/acceptance/test-cases.md`）。
 *
 * 断言落在真像素上：接口交回来的 PNG 用 sharp 解一遍，验长边放大到 8192、
 * 验统一尺寸后画布正好是 1024×1024 且上下补的边是白的、中间还在原图。
 * mock 出的是纯色图，取一个像素就等于这张图的主色，所以「补白」与「原图」不会看混。
 */

/** 取一张图的某个像素。 */
async function pixelAt(bytes: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
}

const WHITE = [255, 255, 255];

/** 建一个 2K、4:3 的任务并跑完，返回任务与那张 2048×1536 的成品图的地址。 */
async function doneTaskWithArtifact(
  request: Parameters<typeof startRun>[0],
  suffix: string,
  uploaded: UploadedAsset[],
): Promise<{ taskId: string; artifactUrl: string }> {
  const { task, assets } = await createTask(request, {
    purpose: "compose",
    suffix,
    outputSize: "2K",
    ratio: "4:3",
  });
  uploaded.push(...assets);

  await startRun(request, task.id);
  const run = (await watchRun(request, task.id)).run;
  expect(run.status, "执行应当跑完").toBe("done");
  expect(run.artifact, "任务应当有成品图").not.toBeNull();

  return { taskId: task.id, artifactUrl: run.artifact!.url };
}

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("AC-F02-3 统一尺寸：4:3 的成品图装进 1024×1024 画布，上下补白", async ({ page }) => {
  const suffix = `F02-fit-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { taskId, artifactUrl } = await doneTaskWithArtifact(page.request, suffix, uploaded);

    const response = await page.request.get(
      `/api/tasks/${taskId}/post-processed?op=fit&w=1024&h=1024`,
    );
    expect(response.status(), "统一尺寸应当成功").toBe(200);
    expect(response.headers()["content-type"]).toContain("image/png");

    const bytes = await response.body();
    const metadata = await sharp(bytes).metadata();
    expect(metadata.width, "画布宽度按请求给的值").toBe(1024);
    expect(metadata.height, "画布高度按请求给的值").toBe(1024);

    // 2048×1536 缩到 1024×768 居中贴上去：上下各留 128 像素白边。
    expect(await pixelAt(bytes, 512, 0), "上边补白").toEqual(WHITE);
    expect(await pixelAt(bytes, 512, 127), "上边补白").toEqual(WHITE);
    expect(await pixelAt(bytes, 512, 896), "下边补白").toEqual(WHITE);
    expect(await pixelAt(bytes, 512, 1023), "下边补白").toEqual(WHITE);

    // 中间是原图的像素：证明图确实贴上去了，不是整张画布都刷成白的。
    const source = await page.request.get(artifactUrl);
    expect(source.status(), "取成品图").toBe(200);
    const sourceColor = await pixelAt(await source.body(), 10, 10);
    expect(sourceColor, "mock 成品图不会是纯白，白边才验得出来").not.toEqual(WHITE);
    expect(await pixelAt(bytes, 512, 512), "画布中间是成品图本身").toEqual(sourceColor);
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("AC-F02-4 放大到 8K 长边：4:3 的成品图长边到 8192、短边等比到 6144", async ({ page }) => {
  const suffix = `F02-upscale-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { taskId } = await doneTaskWithArtifact(page.request, suffix, uploaded);

    const response = await page.request.get(
      `/api/tasks/${taskId}/post-processed?op=upscale&edge=8192`,
    );
    expect(response.status(), "放大应当成功").toBe(200);

    const bytes = await response.body();
    const metadata = await sharp(bytes).metadata();
    expect(metadata.width, "长边放大到 8192").toBe(8192);
    expect(metadata.height, "短边等比到 6144").toBe(6144);
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("AC-F02-5 没有成品图报 409，像素边长越界报 400", async ({ page }) => {
  const suffix = `F02-empty-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    // 同一个任务不执行，就一直不会有成品图：两个参数校验都不依赖成品图。
    const { task, assets } = await createTask(page.request, {
      purpose: "compose",
      suffix,
      outputSize: "2K",
      ratio: "4:3",
    });
    uploaded.push(...assets);

    const noArtifact = await page.request.get(
      `/api/tasks/${task.id}/post-processed?op=upscale&edge=8192`,
    );
    expect(noArtifact.status(), "没有成品图").toBe(409);
    const failure = (await noArtifact.json()) as {
      ok: boolean;
      error: { code: string; details?: { code?: string } };
    };
    expect(failure.ok).toBe(false);
    expect(failure.error.code).toBe("CONFLICT");
    expect(failure.error.details?.code, "业务子码让界面说得清缺什么").toBe("POST_NEEDS_ARTIFACT");

    const badEdge = await page.request.get(
      `/api/tasks/${task.id}/post-processed?op=upscale&edge=100`,
    );
    expect(badEdge.status(), "越界的边长").toBe(400);
    const badEdgeBody = (await badEdge.json()) as { error: { code: string } };
    expect(badEdgeBody.error.code).toBe("VALIDATION_FAILED");

    const badOp = await page.request.get(`/api/tasks/${task.id}/post-processed?op=sharpen`);
    expect(badOp.status(), "不认识的操作").toBe(400);
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("AC-F02-6 详情页后处理面板：两个按钮点下去各下载一张 PNG", async ({ page }) => {
  const suffix = `F02-panel-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { taskId } = await doneTaskWithArtifact(page.request, suffix, uploaded);

    await page.goto(`/tasks/${taskId}`);
    const panel = page.getByTestId("post-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("放大只补像素，不增加细节");

    const upscale = page.getByTestId("post-upscale");
    await expect(upscale).toBeVisible();
    await expect(upscale).toBeEnabled();
    await expect(upscale).toHaveText("放大到 8K 长边");

    const fit = page.getByTestId("post-fit");
    await expect(fit).toBeVisible();
    await expect(fit).toBeEnabled();
    await expect(fit).toHaveText("统一尺寸");

    const upscaleDownload = page.waitForEvent("download");
    await upscale.click();
    const upscaleFile = await upscaleDownload;
    expect(upscaleFile.suggestedFilename(), "文件名带任务标题与操作").toMatch(/-upscale\.png$/);

    const upscaleBytes = await readFile((await upscaleFile.path())!);
    const upscaleMeta = await sharp(upscaleBytes).metadata();
    expect(upscaleMeta.width, "界面上点的那一下真拿到了 8K 长边").toBe(8192);

    // 画布改成 1024×1024 再点一次：输入框的值就是请求参数。
    await page.getByTestId("post-fit-width").fill("1024");
    await page.getByTestId("post-fit-height").fill("1024");

    const fitDownload = page.waitForEvent("download");
    await fit.click();
    const fitFile = await fitDownload;
    expect(fitFile.suggestedFilename(), "文件名带任务标题与操作").toMatch(/-fit\.png$/);

    const fitMeta = await sharp(await readFile((await fitFile.path())!)).metadata();
    expect(fitMeta.width, "统一尺寸用了输入框里的宽").toBe(1024);
    expect(fitMeta.height, "统一尺寸用了输入框里的高").toBe(1024);
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("AC-F02-6 没有成品图时面板两个按钮置灰并说明原因", async ({ page }) => {
  const suffix = `F02-panel-empty-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { task, assets } = await createTask(page.request, {
      purpose: "compose",
      suffix,
      outputSize: "2K",
      ratio: "4:3",
    });
    uploaded.push(...assets);

    await page.goto(`/tasks/${task.id}`);
    await expect(page.getByTestId("post-upscale")).toBeDisabled();
    await expect(page.getByTestId("post-fit")).toBeDisabled();
    await expect(page.getByTestId("post-hint")).toHaveText(
      "这个任务还没有成品图，先执行一次再来后处理",
    );
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});
