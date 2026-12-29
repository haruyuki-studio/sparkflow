import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { GET } from "@/app/api/tasks/[id]/long-image/route";
import { getDb } from "@/lib/db";
import { removeStorageFile, writeStorageFile } from "@/lib/storage";
import { registerFirstUser } from "@/modules/auth/service";
import { stagePlanOf } from "@/modules/pipeline/plan";
import { LONG_IMAGE_TOO_FEW, longImageLayoutOf } from "@/modules/pipeline/long-image";
import {
  createRunRecord,
  finishRunRecord,
  upsertArtifactRecord,
} from "@/modules/pipeline/repo";

/**
 * 商品长图接口（MKACG-1090 MUST 9）。
 *
 * 单测覆盖版式与拼接算法，这一层跑真 PostgreSQL + 真磁盘：接口要真的把「已完成」执行的
 * 成品图按 attempt 顺序读出来拼成一张，尺寸与纯函数算出的版式逐像素一致。
 *
 * 数据自带后缀，跑完连同执行、成品图与磁盘文件一起删掉。
 */
const SUFFIX = "长图集成";
const EMAIL = "long-image@example.com";
const PASSWORD = "long-image-password";

/** 当前请求带的会话令牌；`null` 表示未登录。 */
const sessionToken = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (sessionToken.value ? { name, value: sessionToken.value } : undefined),
    set: () => undefined,
    delete: () => undefined,
  }),
}));

/** 这次用例写到磁盘的成品图，跑完按 storage_key 删掉。 */
const createdKeys: string[] = [];

async function clearData(): Promise<void> {
  // 执行与成品图跟着任务级联删。
  await getDb().task.deleteMany({ where: { title: { contains: SUFFIX } } });
  for (const key of createdKeys.splice(0)) {
    await removeStorageFile(key);
  }
}

async function clearAccounts(): Promise<void> {
  await getDb().session.deleteMany();
  await getDb().user.deleteMany();
}

beforeAll(async () => {
  await clearData();
  await clearAccounts();
  const grant = await registerFirstUser(
    { email: EMAIL, name: "长图", password: PASSWORD },
    { userAgent: "vitest" },
  );
  sessionToken.value = grant.token;
});

afterAll(async () => {
  await clearData();
  await clearAccounts();
});

async function seedTask(): Promise<string> {
  const task = await getDb().task.create({
    data: { title: `${SUFFIX} ${randomUUID().slice(0, 8)}`, purpose: "compose", status: "review" },
    select: { id: true },
  });
  return task.id;
}

/** 造一条已完成的执行 + 一张纯色成品图，模拟 worker 跑完的样子。 */
async function seedArtifact(
  taskId: string,
  attempt: number,
  rgb: [number, number, number],
  width: number,
  height: number,
): Promise<void> {
  const run = await createRunRecord(
    taskId,
    attempt,
    stagePlanOf("compose").map((entry) => entry.key),
  );
  await finishRunRecord(run.id, { status: "done", now: new Date() });

  const bytes = await sharp({
    create: { width, height, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } },
  })
    .png()
    .toBuffer();
  const storageKey = `artifacts/${randomUUID()}.png`;
  await writeStorageFile(storageKey, bytes);
  createdKeys.push(storageKey);
  await upsertArtifactRecord({
    runId: run.id,
    storageKey,
    mimeType: "image/png",
    bytes: bytes.length,
    width,
    height,
  });
}

async function callRoute(taskId: string, query = ""): Promise<Response> {
  return GET(new Request(`http://localhost/api/tasks/${taskId}/long-image${query}`), {
    params: Promise.resolve({ id: taskId }),
  });
}

async function pixelsOf(bytes: Buffer): Promise<{ width: number; height: number; data: Buffer; channels: number }> {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data, channels: info.channels };
}

describe("商品长图接口（集成）", () => {
  test("AC-1090-2 两张成品图合成一张 PNG，尺寸与版式一致，顺序按 attempt", async () => {
    const taskId = await seedTask();
    await seedArtifact(taskId, 1, [255, 0, 0], 400, 300);
    await seedArtifact(taskId, 2, [0, 0, 255], 300, 200);

    const layout = longImageLayoutOf([
      { width: 400, height: 300 },
      { width: 300, height: 200 },
    ]);
    const response = await callRoute(taskId);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");

    const bytes = Buffer.from(await response.arrayBuffer());
    const grid = await pixelsOf(bytes);
    expect(grid.width).toBe(layout.width);
    expect(grid.height).toBe(layout.outputHeight);

    // 第一张在上半、第二张在下半。
    const topOffset = 0;
    expect([grid.data[topOffset]!, grid.data[topOffset + 1]!, grid.data[topOffset + 2]!]).toEqual([255, 0, 0]);
    const bottomOffset = (grid.height - 1) * grid.width * grid.channels;
    expect([grid.data[bottomOffset]!, grid.data[bottomOffset + 1]!, grid.data[bottomOffset + 2]!]).toEqual([
      0, 0, 255,
    ]);
  });

  test("AC-1090-2 只有一张成品图时返回 409 与业务子码", async () => {
    const taskId = await seedTask();
    await seedArtifact(taskId, 1, [0, 128, 0], 200, 200);

    const response = await callRoute(taskId);
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { details: { code: string } } };
    expect(body.error.details.code).toBe(LONG_IMAGE_TOO_FEW);
  });

  test("AC-1090-2 未登录返回 401", async () => {
    const taskId = await seedTask();
    await seedArtifact(taskId, 1, [0, 0, 0], 100, 100);
    await seedArtifact(taskId, 2, [255, 255, 255], 100, 100);

    const token = sessionToken.value;
    sessionToken.value = null;
    try {
      const response = await callRoute(taskId);
      expect(response.status).toBe(401);
    } finally {
      sessionToken.value = token;
    }
  });

  test("任务不存在时返回 404", async () => {
    const response = await callRoute(randomUUID());
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { details: { code: string } } };
    expect(body.error.details.code).toBe("TASK_NOT_FOUND");
  });

  test("?w= 只缩小不放大", async () => {
    const taskId = await seedTask();
    await seedArtifact(taskId, 1, [255, 0, 0], 400, 300);
    await seedArtifact(taskId, 2, [0, 0, 255], 300, 200);

    const layout = longImageLayoutOf([
      { width: 400, height: 300 },
      { width: 300, height: 200 },
    ]);
    const thumbnail = await callRoute(taskId, "?w=100");
    expect(thumbnail.status).toBe(200);
    const metadata = await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata();
    expect(metadata.width).toBe(100);
    expect(metadata.height).toBe(Math.round((layout.outputHeight * 100) / layout.outputWidth));

    // 原图比 100 窄时不会被放大。
    const enlarged = await callRoute(taskId, "?w=99999");
    const enlargedMetadata = await sharp(Buffer.from(await enlarged.arrayBuffer())).metadata();
    expect(enlargedMetadata.width).toBe(layout.outputWidth);
  });
});
