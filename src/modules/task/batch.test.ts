import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATABASE_URL ??= "postgresql://test:test@127.0.0.1:55432/test";
process.env.AUTH_SECRET ??= "test-secret-for-gateway-service-0123456789";

const getAsset = vi.hoisted(() => vi.fn());
const createTaskWithAssetsRecord = vi.hoisted(() => vi.fn());
const createTasksWithAssetsRecord = vi.hoisted(() => vi.fn());

vi.mock("@/modules/asset/service", () => ({
  getAsset,
  listAssets: vi.fn(async () => []),
}));

vi.mock("./repo", () => ({
  createTaskWithAssetsRecord,
  createTasksWithAssetsRecord,
  deleteTaskRecord: vi.fn(),
  findTaskRecord: vi.fn(),
  listTaskAssetRecords: vi.fn(async () => []),
  listTaskAssetRecordsForTasks: vi.fn(async () => []),
  listTaskRecords: vi.fn(async () => []),
  updateTaskStatusRecord: vi.fn(),
  updateTaskWithAssetsRecord: vi.fn(),
}));

import type { TaskDraft } from "./draft";
import type { TaskAssetRef, TaskRecord } from "./repo";
import { createTaskBatch } from "./service";

/**
 * 批量提交（F-04，docs/prd/03-tasks.md 接口表 `POST /api/tasks/batch`）。
 *
 * 这里只验服务层的口径：一张素材一个任务、参数整组复制、去重与上限、贴图合成被拒。
 * 写库与回滚在集成用例里连真库验（`tests/integration/task-batch.test.ts`），
 * 所以记录层用替身：替身按传入顺序回记录，正好用来核对任务顺序。
 */

const MOTIF_IDS = ["motif-a", "motif-b", "motif-c"];

function assetOf(id: string, kind = "motif") {
  return {
    id,
    name: `图案-${id}`,
    kind,
    kindLabel: "图案源图",
    imageUrl: `/api/assets/${id}/image`,
  };
}

function recordOf(draft: TaskDraft, index: number): TaskRecord {
  return {
    id: `task-${index + 1}`,
    title: draft.title,
    purpose: draft.purpose,
    status: "draft",
    ratio: draft.ratio,
    material: draft.material,
    outputSize: draft.outputSize,
    sceneStyle: draft.sceneStyle,
    category: draft.category,
    surface: draft.surface,
    unifyLight: draft.unifyLight,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

/** 建任务时传进记录层的槽位：外层是每次调用，中层是这一批的每条任务，内层是那条任务的槽位。 */
function writtenRefs(): TaskAssetRef[][][] {
  return createTasksWithAssetsRecord.mock.calls.map(([entries]) =>
    (entries as { refs: TaskAssetRef[] }[]).map((entry) => entry.refs),
  );
}

beforeEach(() => {
  getAsset.mockReset();
  getAsset.mockImplementation(async (id: string) => assetOf(id));
  createTaskWithAssetsRecord.mockReset();
  createTasksWithAssetsRecord.mockReset();
  createTasksWithAssetsRecord.mockImplementation(
    async (entries: { draft: TaskDraft }[]) =>
      entries.map((entry, index) => recordOf(entry.draft, index)),
  );
});

describe("createTaskBatch", () => {
  it("AC-F04-1 三张图案源图建三个任务，五项参数一致且顺序与素材顺序相同", async () => {
    const tasks = await createTaskBatch({
      purpose: "scene",
      assetIds: MOTIF_IDS,
      ratio: "4:3",
      material: "TPU",
      outputSize: "4K",
      category: "桌布",
      surface: "餐桌",
      sceneStyle: "ins 简约",
      unifyLight: true,
    });

    expect(tasks).toHaveLength(3);
    expect(tasks.map((task) => task.id)).toEqual(["task-1", "task-2", "task-3"]);
    expect(tasks.map((task) => task.title)).toEqual([
      "生成场景 · 图案-motif-a",
      "生成场景 · 图案-motif-b",
      "生成场景 · 图案-motif-c",
    ]);

    // 每张素材单独占同一格：一次批量只写一批，槽位顺序与素材顺序一致。
    expect(writtenRefs()).toEqual([
      MOTIF_IDS.map((assetId) => [{ role: "motif", assetId }]),
    ]);

    for (const task of tasks) {
      expect(task).toMatchObject({
        purpose: "scene",
        status: "draft",
        ratio: "4:3",
        material: "TPU",
        outputSize: "4K",
        category: "桌布",
        surface: "餐桌",
        sceneStyle: "ins 简约",
        unifyLight: true,
      });
    }

    // 素材名跟着任务走：详情与摘要要能回看这一批各自用的是哪张图。
    expect(tasks.map((task) => task.assets)).toEqual([
      [{ role: "motif", assetId: "motif-a", name: "图案-motif-a", imageUrl: "/api/assets/motif-a/image" }],
      [{ role: "motif", assetId: "motif-b", name: "图案-motif-b", imageUrl: "/api/assets/motif-b/image" }],
      [{ role: "motif", assetId: "motif-c", name: "图案-motif-c", imageUrl: "/api/assets/motif-c/image" }],
    ]);
  });

  it("AC-F04-1 非场景用途的批量任务不带场景风格与承载物", async () => {
    const tasks = await createTaskBatch({
      purpose: "seamless",
      assetIds: ["motif-a"],
      ratio: "1:1",
      material: "棉麻",
      outputSize: "2K",
      category: "餐桌垫",
      unifyLight: false,
    });

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ sceneStyle: null, surface: null, unifyLight: false });
  });

  it("AC-F04-2 重复的素材 id 去重后只建两个任务，顺序按首次出现", async () => {
    getAsset.mockImplementation(async (id: string) => assetOf(id, "white"));
    const tasks = await createTaskBatch({
      purpose: "white",
      assetIds: ["motif-b", "motif-a", "motif-b"],
      ratio: "4:3",
      material: "TPU",
      outputSize: "8K",
      category: "桌布",
      unifyLight: true,
    });

    expect(tasks.map((task) => task.id)).toEqual(["task-1", "task-2"]);
    expect(writtenRefs()).toEqual([
      [
        [{ role: "white", assetId: "motif-b" }],
        [{ role: "white", assetId: "motif-a" }],
      ],
    ]);
  });

  it("AC-F04-2 超过 12 张素材直接拒绝，且不写库", async () => {
    const assetIds = Array.from({ length: 13 }, (_, index) => `motif-${index + 1}`);

    await expect(
      createTaskBatch({
        purpose: "scene",
        assetIds,
        ratio: "4:3",
        material: "TPU",
        outputSize: "8K",
        category: "桌布",
        surface: "餐桌",
        sceneStyle: "ins 简约",
        unifyLight: true,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: "一次最多提交 12 张素材",
      details: { code: "TASK_BATCH_ASSETS_TOO_MANY", max: 12, count: 13 },
    });

    expect(createTasksWithAssetsRecord).not.toHaveBeenCalled();
  });

  it("AC-F04-2 贴图合成被拒绝，信息说明两个槽位的组合口径未定", async () => {
    await expect(
      createTaskBatch({
        purpose: "compose",
        assetIds: ["motif-a", "motif-b"],
        ratio: "4:3",
        material: "TPU",
        outputSize: "8K",
        category: "桌布",
        surface: "餐桌",
        sceneStyle: "ins 简约",
        unifyLight: true,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: "贴图合成有两个槽位，批量的组合口径未定",
      details: { code: "TASK_BATCH_PURPOSE_UNSUPPORTED", purpose: "compose" },
    });

    expect(createTasksWithAssetsRecord).not.toHaveBeenCalled();
  });

  it("AC-F04-2 一张素材都没给时拒绝", async () => {
    await expect(
      createTaskBatch({
        purpose: "scene",
        assetIds: [],
        ratio: "4:3",
        material: "TPU",
        outputSize: "8K",
        category: "桌布",
        surface: "餐桌",
        sceneStyle: "ins 简约",
        unifyLight: true,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: "至少选一张素材",
      details: { code: "TASK_BATCH_ASSETS_EMPTY" },
    });
  });

  it("素材类型与槽位不符时整批不写库", async () => {
    getAsset.mockImplementation(async (id: string) =>
      id === "motif-b" ? assetOf(id, "scene") : assetOf(id),
    );

    await expect(
      createTaskBatch({
        purpose: "scene",
        assetIds: MOTIF_IDS,
        ratio: "4:3",
        material: "TPU",
        outputSize: "8K",
        category: "桌布",
        surface: "餐桌",
        sceneStyle: "ins 简约",
        unifyLight: true,
      }),
    ).rejects.toMatchObject({ status: 400, details: { code: "TASK_ASSET_KIND_MISMATCH" } });

    expect(createTasksWithAssetsRecord).not.toHaveBeenCalled();
  });
});
