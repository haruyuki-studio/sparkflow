import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { loginInBrowser } from "./support/auth";
import {
  createTask,
  dropTasks,
  startRun,
  uploadAsset,
  watchRun,
  type UploadedAsset,
} from "./support/acceptance";

/**
 * 需求验收矩阵 §3.1 的 C07 / C16（成品图尺寸与下载）。
 *
 * 尺寸断言落在「真的能读出来的像素」上：执行记录里的 `artifact.width/height` 只是元数据，
 * 用例把成品图取回来交给 sharp 解一遍，读到的像素才算数（`src/modules/pipeline/paths.ts` 的档位换算）。
 */

/**
 * 档位与比例换算出的成品图像素（长边取档位，短边按比例取整到 32）。
 * 8K 的 8192 超出上游单边上限 4096，超出部分是落盘前上采样出来的（F-03）。
 */
const SIZE_CASES = [
  { outputSize: "8K", ratio: "4:3", width: 8192, height: 6144 },
  { outputSize: "8K", ratio: "3:4", width: 6144, height: 8192 },
  { outputSize: "4K", ratio: "4:3", width: 4096, height: 3072 },
  { outputSize: "2K", ratio: "4:3", width: 2048, height: 1536 },
] as const;

test.beforeEach(async ({ page }) => {
  await loginInBrowser(page);
});

test("C07 成品图尺寸随输出档位与比例变化，像素与档位换算一致", async ({ page }) => {
  const suffix = `C07-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const motif = await uploadAsset(page.request, suffix, "motif");
    uploaded.push(motif);

    for (const item of SIZE_CASES) {
      const { task } = await createTask(page.request, {
        purpose: "seamless",
        suffix,
        outputSize: item.outputSize,
        ratio: item.ratio,
        assets: [motif],
      });
      await startRun(page.request, task.id);
      const { run } = await watchRun(page.request, task.id);
      expect(run.status, `${item.outputSize} ${item.ratio} 应当跑完`).toBe("done");
      const artifact = run.artifact;
      expect(artifact, `${item.outputSize} ${item.ratio} 应当有成品图`).not.toBeNull();

      // 执行记录里的元数据。
      expect({ width: artifact!.width, height: artifact!.height }).toEqual({
        width: item.width,
        height: item.height,
      });

      // 真像素：取回成品图交给 sharp 解一遍。
      const response = await page.request.get(artifact!.url);
      expect(response.status(), "取成品图").toBe(200);
      const metadata = await sharp(await response.body()).metadata();
      expect({ width: metadata.width, height: metadata.height }).toEqual({
        width: item.width,
        height: item.height,
      });
    }
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});

test("C16 「下载成品图」取到的是同一张成品图，可解码", async ({ page }) => {
  const suffix = `C16-${Date.now()}`;
  const uploaded: UploadedAsset[] = [];

  try {
    const { task, assets } = await createTask(page.request, {
      purpose: "seamless",
      suffix,
      outputSize: "2K",
      ratio: "1:1",
    });
    uploaded.push(...assets);
    await startRun(page.request, task.id);
    const { run } = await watchRun(page.request, task.id);
    expect(run.status).toBe("done");
    const artifact = run.artifact;
    expect(artifact, "下载用例需要一张成品图").not.toBeNull();

    await page.goto(`/tasks/${task.id}`);
    const link = page.getByTestId("artifact-download");
    await expect(link).toBeVisible();
    await expect(link).toHaveText("下载成品图");

    const downloadPromise = page.waitForEvent("download");
    await link.click();
    const download = await downloadPromise;
    const suggested = download.suggestedFilename();
    expect(suggested, "下载文件名应带扩展名").toMatch(/\.(png|jpg|jpeg|webp)$/i);

    const path = await download.path();
    expect(path, "下载应当落到临时文件").toBeTruthy();
    const downloaded = await readFile(path!);

    // 与接口给的是同一份字节。
    const response = await page.request.get(artifact!.url);
    expect(response.status(), "取成品图").toBe(200);
    expect(response.headers()["content-type"]).toContain("image/");
    const served = await response.body();
    expect(downloaded.byteLength).toBeGreaterThan(0);
    expect(Buffer.compare(downloaded, served), "下载的字节应与接口返回的一致").toBe(0);

    // 能被图片库解码，说明不是一段错误页。
    const metadata = await sharp(downloaded).metadata();
    expect(metadata.width).toBe(artifact!.width);
    expect(metadata.height).toBe(artifact!.height);
    expect(metadata.format).toBeTruthy();
  } finally {
    await dropTasks(page.request, suffix, uploaded);
  }
});
