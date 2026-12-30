import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { getDb } from "@/lib/db";
import { createAssetFromUpload, removeAsset } from "@/modules/asset/service";
import { buildTaskDraft } from "@/modules/task/draft";
import { createTasksWithAssetsRecord } from "@/modules/task/repo";
import { createTaskBatch } from "@/modules/task/service";

/**
 * 批量提交的集成测试（F-04，AC-F04-3）：N 条任务与它们的槽位在同一个事务里，
 * 任一条写库失败时整批不留残留。
 *
 * 让第 2 条失败的办法是给它一个不存在的素材 id：`task_asset.asset_id` 对 `asset` 是外键，
 * 第 1 条已经写进去的任务行与槽位行必须跟着回滚 —— 这正是纯函数单测看不到的那一层。
 *
 * 数据自带后缀，跑完按后缀清掉。
 */
const SUFFIX = "批量提交集成";

/** 1×1 的合法 PNG：够让真实类型判定认出 `image/png`。 */
const PNG_BYTES = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

async function clearData(): Promise<void> {
  const db = getDb();
  // 先删任务：task_asset 对 asset 是 Restrict，反着删会被外键挡住。
  await db.task.deleteMany({ where: { title: { contains: SUFFIX } } });
  const strays = await db.asset.findMany({
    where: { name: { contains: SUFFIX } },
    select: { id: true },
  });
  for (const stray of strays) await removeAsset(stray.id);
}

async function makeMotif(tag: string) {
  return createAssetFromUpload({
    name: `图案源图 ${SUFFIX} ${tag}`,
    kind: "motif",
    originalFileName: `${tag}.png`,
    bytes: PNG_BYTES,
  });
}

beforeAll(clearData);
afterAll(clearData);

describe("批量提交（集成）", () => {
  test("AC-F04-3 第 2 条任务写库失败时整批回滚，库里不留残留", async () => {
    const motif = await makeMotif("rollback");
    const draft = buildTaskDraft(
      {
        purpose: "scene",
        assetIds: [{ role: "motif", assetId: motif.id }],
        ratio: "4:3",
        material: "TPU",
        outputSize: "8K",
        category: "桌布",
        surface: "餐桌",
        sceneStyle: "ins 简约",
        unifyLight: true,
      },
      [{ role: "motif", assetId: motif.id, name: motif.name, kind: motif.kind }],
    );

    await expect(
      createTasksWithAssetsRecord([
        { draft, refs: [{ role: "motif", assetId: motif.id }] },
        { draft, refs: [{ role: "motif", assetId: "no-such-asset" }] },
      ]),
    ).rejects.toThrow();

    const db = getDb();
    expect(await db.task.count({ where: { title: { contains: SUFFIX } } })).toBe(0);
    // 第 1 条的槽位行也必须一起回滚：只剩任务行没有槽位同样是残留。
    expect(await db.taskAsset.count({ where: { assetId: motif.id } })).toBe(0);
  });

  test("一次批量写 N 条任务，每条只挂自己那张素材", async () => {
    const motifs = [await makeMotif("batch-a"), await makeMotif("batch-b"), await makeMotif("batch-c")];

    const tasks = await createTaskBatch({
      purpose: "scene",
      assetIds: motifs.map((motif) => motif.id),
      ratio: "4:3",
      material: "TPU",
      outputSize: "4K",
      category: "桌布",
      surface: "餐桌",
      sceneStyle: "ins 简约",
      unifyLight: true,
    });

    expect(tasks).toHaveLength(3);
    expect(tasks.map((task) => task.assets.map((asset) => asset.assetId))).toEqual(
      motifs.map((motif) => [motif.id]),
    );

    const db = getDb();
    const rows = await db.task.findMany({
      where: { id: { in: tasks.map((task) => task.id) } },
      select: { id: true, outputSize: true, sceneStyle: true, status: true },
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({ outputSize: "4K", sceneStyle: "ins 简约", status: "draft" });
    }
  });
});
