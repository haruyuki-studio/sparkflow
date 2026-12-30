import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import { createAssetFromUpload, removeAsset } from "@/modules/asset/service";
import { createTask, getTask } from "@/modules/task/service";

/**
 * 任务创建的集成测试：槽位校验与素材类型核对都要真的读一次素材表，
 * 纯函数单测（`src/modules/task/slots.test.ts`）覆盖不到这一层。
 *
 * 素材用真实字节上传（`createAssetFromUpload`）：类型判定与落盘都按字节走，
 * 和界面上的上传是同一条路径，不用手工拼库里的行。
 *
 * 数据自带后缀，跑完按后缀清掉 —— 素材连同磁盘文件一起删，不依赖库里的既有数据。
 */
const SUFFIX = "任务服务集成";

/** 1×1 的合法 PNG：够让真实类型判定认出 `image/png`。 */
const PNG_BYTES = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const KIND_LABELS = { motif: "图案源图", scene: "场景底图", white: "白底底图" } as const;

async function clearData(): Promise<void> {
  const db = getDb();
  // 先删任务：task_asset 对 asset 是 Restrict，反着删会被外键挡住。
  await db.task.deleteMany({ where: { title: { contains: SUFFIX } } });
  // 素材走 service 删，磁盘上的字节跟着一起清掉。
  const strays = await db.asset.findMany({
    where: { name: { contains: SUFFIX } },
    select: { id: true },
  });
  for (const stray of strays) await removeAsset(stray.id);
}

async function makeAsset(kind: keyof typeof KIND_LABELS, tag: string) {
  return createAssetFromUpload({
    name: `${KIND_LABELS[kind]} ${SUFFIX} ${tag}`,
    kind,
    originalFileName: `${tag}.png`,
    bytes: PNG_BYTES,
  });
}

beforeAll(clearData);
afterAll(clearData);

describe("任务创建（集成）", () => {
  test("槽位与素材类型不符时拒绝，并点名该用途需要什么", async () => {
    const motif = await makeAsset("motif", "mismatch-motif");
    const white = await makeAsset("white", "mismatch-white");

    // 白底底图被放进「场景底图」这一格：格子对了、类型不对，也要挡住。
    const caught = await createTask({
      purpose: "compose",
      assetIds: [
        { role: "motif", assetId: motif.id },
        { role: "scene", assetId: white.id },
      ],
      ratio: "4:3",
      material: "TPU",
      outputSize: "8K",
      category: "桌布",
      unifyLight: true,
    }).catch((error: unknown) => error);

    expect(isAppError(caught)).toBe(true);
    if (!isAppError(caught)) throw new Error("素材类型不符应当抛出 AppError");
    expect(caught.details?.code).toBe("TASK_ASSET_KIND_MISMATCH");
    expect(caught.message).toContain("这个用途需要图案源图与场景底图");
    expect(caught.message).toContain("白底底图");

    // 校验不通过时不落库。
    const db = getDb();
    expect(await db.task.count({ where: { title: { contains: SUFFIX } } })).toBe(0);
  });

  test("槽位配齐且类型相符时落库，标题按用途与主素材派生", async () => {
    const motif = await makeAsset("motif", "create-motif");
    const scene = await makeAsset("scene", "create-scene");

    const task = await createTask({
      purpose: "compose",
      assetIds: [
        { role: "motif", assetId: motif.id },
        { role: "scene", assetId: scene.id },
      ],
      ratio: "4:3",
      material: "TPU",
      outputSize: "8K",
      category: "桌布",
      unifyLight: true,
    });

    expect(task.title).toBe(`贴图合成 · ${motif.name}`);
    expect(task.status).toBe("draft");
    expect(task.statusLabel).toBe("草稿");

    // 上传走的是真实字节：读图地址由素材模块给，任务视图原样透传（卡片缩略图用它）。
    expect(motif.imageUrl).toBe(`/api/files/assets/${motif.id}`);

    const stored = await getTask(task.id);
    expect(stored.assets.map((asset) => asset.role).sort()).toEqual(["motif", "scene"]);
    expect(stored.assets.map((asset) => asset.name).sort()).toEqual([motif.name, scene.name].sort());
    expect(stored.assets.every((asset) => asset.imageUrl?.startsWith("/api/files/assets/"))).toBe(true);
  });
});
