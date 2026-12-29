import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { loginInBrowser } from "./support/auth";
import {
  createTask,
  dropTasks,
  startRun,
  watchRun,
  withPool,
  type UploadedAsset,
} from "./support/acceptance";

/**
 * 需求验收矩阵 §3.1 的 C29（商品长图，MKACG-1090 MUST 9）。
 *
 * 断言落在真像素上：长图取回来交给 sharp 解一遍，宽度取两张成品图里最窄的一张、
 * 高度是两张等比缩放后的高度之和，上半是第一次执行的成品图、下半是重做后的那张。
 * 顺序这一条只有「两次执行的颜色不同」才能验，所以重做前先把材质换掉。
 */

/** 取一张图的某个像素：mock 出的是纯色图，取角落的像素就等于这张图的主色。 */
async function pixelAt(bytes: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [data[offset]!, data[offset + 1]!, data[offset + 2]!];
}

async function mainColorOf(
  request: Parameters<typeof startRun>[0],
  url: string,
): Promise<number[]> {
  const response = await request.get(url);
  expect(response.status(), "取成品图").toBe(200);
  return pixelAt(await response.body(), 10, 10);
}

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("C29 生成商品长图：预览可见，下载的长图按执行顺序拼接", async ({ page }) => {
  const suffix = `C29-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { task, assets } = await createTask(page.request, {
      purpose: "compose",
      suffix,
      outputSize: "2K",
      ratio: "4:3",
    });
    uploaded.push(...assets);

    await startRun(page.request, task.id);
    const first = (await watchRun(page.request, task.id)).run;
    expect(first.status, "第一次执行应当跑完").toBe("done");
    const firstArtifact = first.artifact;
    expect(firstArtifact, "第一次执行应当有成品图").not.toBeNull();

    // 直接改库里的材质再按建议重做：重做接口不改任务参数，只多一次执行与一张成品图，
    // 而 mock 出图颜色由提示词派生，材质一变颜色就变，长图的拼接顺序才验得出来。
    await withPool(async (pool) => {
      await pool.query(`UPDATE "task" SET "material" = $1 WHERE "id" = $2`, ["真丝缎面", task.id]);
    });
    const rework = await page.request.post(`/api/tasks/${task.id}/runs`, {
      data: { directions: ["底色冷暖"], note: "商品长图验收" },
    });
    expect(rework.status(), "按建议重做").toBe(202);

    const second = (await watchRun(page.request, task.id)).run;
    expect(second.status, "重做的那次应当跑完").toBe("done");
    const secondArtifact = second.artifact;
    expect(secondArtifact, "重做的那次应当有成品图").not.toBeNull();

    const firstColor = await mainColorOf(page.request, firstArtifact!.url);
    const secondColor = await mainColorOf(page.request, secondArtifact!.url);
    expect(firstColor, "两次执行的成品图颜色应当不同，长图顺序才验得出来").not.toEqual(secondColor);

    await page.goto(`/tasks/${task.id}`);
    const generate = page.getByTestId("long-image-generate");
    await expect(generate).toBeVisible();
    await expect(generate).toBeEnabled();
    await expect(generate).toHaveText("生成商品长图");
    await generate.click();

    const preview = page.getByTestId("long-image-preview");
    await expect(preview).toBeVisible();
    await expect
      .poll(async () => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("long-image-download").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename(), "长图应当是可解码的 PNG").toMatch(/\.png$/i);

    const path = await download.path();
    expect(path, "下载应当落到临时文件").toBeTruthy();
    const bytes = await readFile(path!);

    const width = Math.min(firstArtifact!.width, secondArtifact!.width);
    const firstHeight = Math.round((firstArtifact!.height * width) / firstArtifact!.width);
    const secondHeight = Math.round((secondArtifact!.height * width) / secondArtifact!.width);
    const metadata = await sharp(bytes).metadata();
    expect(metadata.width, "长图宽度取两张里最窄的一张").toBe(width);
    expect(metadata.height, "长图高度是两张等比缩放后的高度之和").toBe(firstHeight + secondHeight);

    // 上半是第一次执行、下半是重做的那次：接缝处不留白。
    expect(await pixelAt(bytes, 10, 10)).toEqual(firstColor);
    expect(await pixelAt(bytes, 10, firstHeight - 10)).toEqual(firstColor);
    expect(await pixelAt(bytes, 10, firstHeight + 10)).toEqual(secondColor);
    expect(await pixelAt(bytes, 10, metadata.height! - 10)).toEqual(secondColor);
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C29 只有一张成品图时按钮置灰并说明原因", async ({ page }) => {
  const suffix = `C29-single-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { task, assets } = await createTask(page.request, {
      purpose: "compose",
      suffix,
      outputSize: "2K",
      ratio: "4:3",
    });
    uploaded.push(...assets);

    await startRun(page.request, task.id);
    const run = (await watchRun(page.request, task.id)).run;
    expect(run.status).toBe("done");

    await page.goto(`/tasks/${task.id}`);
    await expect(page.getByTestId("long-image-generate")).toBeDisabled();
    await expect(page.getByTestId("long-image-hint")).toHaveText("至少要两张成品图才能合成商品长图");
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});
