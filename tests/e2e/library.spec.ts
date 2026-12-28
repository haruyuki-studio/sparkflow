import { readdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { ensureAccount, loginInBrowser } from "./support/auth";

/**
 * 素材库（MKACG-1069 AC-1、AC-2）。
 *
 * 覆盖「上传 → 出现在列表 → 按类型筛选命中 → 打开详情 → 主操作带素材进向导」这一整条路，
 * 以及「超 20MB / 非 JPG PNG 被挡下且不落盘」。
 *
 * 20MB 与「assets/」子目录名是产品口径（docs/prd/02-library.md MUST 4、docs/architecture.md 第 5 节），
 * 这里按字面值断言：上限一旦被改动，本用例必须红，不允许悄悄跟着变。
 */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const ASSET_STORAGE_DIR = "assets";
const shots = path.join("test-results", "shots");

/** 1×1 的 PNG：只要能过魔数判定并渲染成一块颜色即可，用例不比对像素。 */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const GIF_1X1 = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");

/** 超过上限的「PNG」：魔数是对的，所以被拒的原因只能是体积。 */
function oversizedPng(): Buffer {
  const buffer = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0);
  PNG_1X1.copy(buffer, 0);
  return buffer;
}

function uniqueName(): string {
  const stamp = `${Date.now().toString(36)}-${Math.floor(Math.random() * 10_000).toString(36)}`;
  return `验收素材-${stamp}`;
}

async function assetCount(request: APIRequestContext): Promise<number> {
  const response = await request.get("/api/assets");
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { data: { assets: unknown[] } };
  return body.data.assets.length;
}

/** 存储目录里实际存在的素材文件数：用来证明「失败的上传没有留下字节」。 */
async function storedFileCount(): Promise<number> {
  const root = path.resolve(process.env.UPLOAD_DIR ?? "./data/uploads");
  try {
    const entries = await readdir(path.join(root, ASSET_STORAGE_DIR));
    return entries.length;
  } catch {
    return 0;
  }
}

test.beforeEach(async ({ page, request }) => {
  await ensureAccount(request);
  await loginInBrowser(page);
});

test("AC-1 上传图片后出现在列表，按类型筛选命中，详情主操作带素材进向导", async ({ page, request }) => {
  const name = uniqueName();
  const png = PNG_1X1;

  await page.goto("/library");
  await expect(page.getByRole("heading", { level: 1, name: "素材库" })).toBeVisible();

  // 上传：选图 → 填素材名 → 选场景底图 → 加入素材库。
  await page.getByRole("button", { name: "上传素材" }).first().click();
  await page.setInputFiles("#asset-upload-file", {
    name: "scene.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.getByLabel("素材名称").fill(name);
  await page.getByLabel("素材类型").selectOption("scene");
  await page.getByRole("button", { name: "加入素材库" }).click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  const card = page.getByRole("button", { name: new RegExp(name) });
  await expect(card).toBeVisible();

  // 详情要用到素材 id：从接口取，顺带确认这一行真的入库了。
  const listed = await request.get(`/api/assets?q=${encodeURIComponent(name)}`);
  const listedBody = (await listed.json()) as {
    data: { assets: { id: string; name: string; kind: string }[] };
  };
  const asset = listedBody.data.assets.find((item) => item.name === name);
  expect(asset, "上传后的素材没有出现在接口结果里").toBeTruthy();
  expect(asset!.kind).toBe("scene");

  await page.screenshot({ path: path.join(shots, "library.png"), fullPage: true });

  // 按类型筛选：场景底图下能命中，图案源图下不出现。
  await page.getByRole("button", { name: "场景底图", exact: true }).click();
  await expect(page.getByRole("button", { name: "场景底图", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(card).toBeVisible();

  await page.getByRole("button", { name: "图案源图", exact: true }).click();
  await expect(card).toHaveCount(0);

  // 搜索与筛选可叠加：关键词命中回列表，无匹配时给出可读文案。
  await page.getByRole("button", { name: "全部", exact: true }).click();
  await page.getByLabel("搜索素材").fill(name);
  await expect(card).toBeVisible();
  await page.getByLabel("搜索素材").fill(`${name}-对不上`);
  await expect(page.getByText("没有匹配的素材")).toBeVisible();
  await page.getByLabel("搜索素材").fill("");

  // 详情弹窗：大图 + 类型 + 主操作；场景底图只给「贴图合成」。
  await expect(card).toBeVisible();
  await card.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name })).toBeVisible();
  await expect(dialog.getByRole("link")).toHaveCount(1);
  await page.screenshot({ path: path.join(shots, "library-detail.png"), fullPage: true });

  await dialog.getByRole("link", { name: "贴图合成" }).click();
  await expect(page).toHaveURL(`/tasks/new?purpose=compose&asset=${asset!.id}`);

  // 收尾：删掉本用例建的素材，别给下一轮留数据。
  const removed = await request.delete(`/api/assets/${asset!.id}`);
  expect(removed.status()).toBe(200);
});

test("AC-1 图案源图与白底底图的主操作各自正确", async ({ page, request }) => {
  const created: string[] = [];

  for (const [kind, purpose, actionLabel] of [
    ["motif", "seamless", "四方连续"],
    ["white", "white", "白底处理"],
  ] as const) {
    const name = uniqueName();
    const response = await request.post("/api/assets", {
      multipart: {
        file: { name: `${kind}.png`, mimeType: "image/png", buffer: PNG_1X1 },
        name,
        kind,
      },
    });
    expect(response.status()).toBe(201);
    const body = (await response.json()) as { data: { asset: { id: string } } };
    created.push(body.data.asset.id);

    await page.goto("/library");
    await page.getByLabel("搜索素材").fill(name);
    await page.getByRole("button", { name: new RegExp(name) }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name })).toBeVisible();
    await dialog.getByRole("link", { name: actionLabel }).click();
    await expect(page).toHaveURL(`/tasks/new?purpose=${purpose}&asset=${body.data.asset.id}`);
  }

  for (const id of created) {
    const removed = await request.delete(`/api/assets/${id}`);
    expect(removed.status()).toBe(200);
  }
});

test("AC-2 超过 20MB 与非 JPG/PNG 都被拒绝，给出可读原因且不落盘", async ({ page, request }) => {
  const beforeAssets = await assetCount(request);
  const beforeFiles = await storedFileCount();

  // 界面这一层：选好图就把原因显示出来，不用等点了提交才知道。
  await page.goto("/library");
  await page.getByRole("button", { name: "上传素材" }).first().click();
  await page.setInputFiles("#asset-upload-file", {
    name: "big.png",
    mimeType: "image/png",
    buffer: oversizedPng(),
  });
  // 只认上传弹窗里的提示：Next 的路由播报器也带 role="alert"。
  const uploadDialog = page.getByRole("dialog");
  await expect(uploadDialog.getByRole("alert")).toContainText("20MB");

  await page.setInputFiles("#asset-upload-file", {
    name: "anim.gif",
    mimeType: "image/gif",
    buffer: GIF_1X1,
  });
  await expect(uploadDialog.getByRole("alert")).toContainText("不是 JPG 或 PNG 图片");

  // 接口这一层：绕过界面直接提交，服务端仍要拒，并且不留下文件。
  const oversize = await request.post("/api/assets", {
    multipart: {
      file: { name: "big.png", mimeType: "image/png", buffer: oversizedPng() },
      name: uniqueName(),
      kind: "scene",
    },
  });
  expect(oversize.status()).toBe(413);
  const oversizeBody = (await oversize.json()) as { error: { code: string; message: string } };
  expect(oversizeBody.error.code).toBe("FILE_TOO_LARGE");
  expect(oversizeBody.error.message).toContain("20MB");

  // 扩展名与浏览器给的 MIME 都写成 PNG，内容其实是 GIF：按内容判定仍然拒绝。
  const disguised = await request.post("/api/assets", {
    multipart: {
      file: { name: "disguised.png", mimeType: "image/png", buffer: GIF_1X1 },
      name: uniqueName(),
      kind: "scene",
    },
  });
  expect(disguised.status()).toBe(415);
  const disguisedBody = (await disguised.json()) as { error: { code: string; message: string } };
  expect(disguisedBody.error.code).toBe("UNSUPPORTED_TYPE");
  expect(disguisedBody.error.message).toBe("只支持 JPG 与 PNG 图片");

  expect(await assetCount(request)).toBe(beforeAssets);
  expect(await storedFileCount()).toBe(beforeFiles);
});
