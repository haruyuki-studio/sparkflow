/**
 * 任务与任务素材的持久化（docs/prd/00-overview.md 第 7 节 `task`、`task_asset`）。
 */
import { getDb } from "@/lib/db";
import type { TaskDraft } from "./draft";

export interface TaskRecord {
  id: string;
  title: string;
  purpose: string;
  status: string;
  ratio: string | null;
  material: string | null;
  outputSize: string | null;
  sceneStyle: string | null;
  category: string | null;
  surface: string | null;
  unifyLight: boolean | null;
  createdAt: Date;
  updatedAt: Date;
}

const TASK_SELECT = {
  id: true,
  title: true,
  purpose: true,
  status: true,
  ratio: true,
  material: true,
  outputSize: true,
  sceneStyle: true,
  category: true,
  surface: true,
  unifyLight: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface TaskListFilter {
  status?: string;
  /** 搜索词匹配任务名与场景风格（docs/prd/03-tasks.md 接口约定）。 */
  q?: string;
}

export async function listTaskRecords(filter: TaskListFilter = {}): Promise<TaskRecord[]> {
  const q = filter.q?.trim();

  return getDb().task.findMany({
    where: {
      ...(filter.status ? { status: filter.status } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" as const } },
              { sceneStyle: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
    select: TASK_SELECT,
    // 列表按最近改动排：刚走完一步的任务浮到最上面（docs/prd/03-tasks.md SHOULD）。
    orderBy: { updatedAt: "desc" },
  });
}

export async function findTaskRecord(id: string): Promise<TaskRecord | null> {
  return getDb().task.findUnique({ where: { id }, select: TASK_SELECT });
}

export interface TaskAssetRef {
  role: string;
  assetId: string;
}

/** 一条待建任务的草稿与它的素材槽位。 */
interface TaskDraftEntry {
  draft: TaskDraft;
  refs: readonly TaskAssetRef[];
}

/**
 * 建任务与它的素材槽位在同一个事务里：任务没有槽位就执行不了，
 * 不能出现「任务建好了、槽位没写上」的中间态。
 */
export async function createTaskWithAssetsRecord(
  draft: TaskDraft,
  refs: readonly TaskAssetRef[],
): Promise<TaskRecord> {
  const [task] = await createTasksWithAssetsRecord([{ draft, refs }]);
  return task;
}

/**
 * 批量建任务（F-04）：N 条任务与它们的槽位在同一个事务里写，任一条失败整体回滚。
 *
 * 单条创建也走这里（取唯一的那条），写库路径只有一份。
 * 逐条顺序写而不是 `createMany`：任务行要拿回 id 才能写槽位，而返回值的顺序
 * 必须与传入的 `entries` 一致（AC-F04-1 按素材顺序核对）。
 */
export async function createTasksWithAssetsRecord(
  entries: readonly TaskDraftEntry[],
): Promise<TaskRecord[]> {
  return getDb().$transaction(async (tx) => {
    const tasks: TaskRecord[] = [];
    for (const entry of entries) {
      const task = await tx.task.create({ data: entry.draft, select: TASK_SELECT });
      await tx.taskAsset.createMany({
        data: entry.refs.map((ref) => ({
          taskId: task.id,
          role: ref.role,
          assetId: ref.assetId,
        })),
      });
      tasks.push(task);
    }
    return tasks;
  });
}

/**
 * 改草稿任务的参数与素材槽位，两件事同一个事务：槽位整组替换。
 *
 * 槽位以（任务 × 槽位）为主键，换图就是删掉旧行再写新行 —— 一次 deleteMany + createMany
 * 比为每一格判断 insert 还是 update 更直白，草稿任务的槽位最多两格。
 */
export async function updateTaskWithAssetsRecord(
  id: string,
  draft: TaskDraft,
  refs: readonly TaskAssetRef[],
): Promise<TaskRecord> {
  return getDb().$transaction(async (tx) => {
    const task = await tx.task.update({ where: { id }, data: draft, select: TASK_SELECT });
    await tx.taskAsset.deleteMany({ where: { taskId: id } });
    await tx.taskAsset.createMany({
      data: refs.map((ref) => ({ taskId: id, role: ref.role, assetId: ref.assetId })),
    });
    return task;
  });
}

export async function updateTaskStatusRecord(id: string, status: string): Promise<TaskRecord> {
  return getDb().task.update({ where: { id }, data: { status }, select: TASK_SELECT });
}

export async function deleteTaskRecord(id: string): Promise<void> {
  await getDb().task.delete({ where: { id } });
}

export interface TaskAssetRecord {
  taskId: string;
  role: string;
  assetId: string;
}

export async function listTaskAssetRecords(taskId: string): Promise<TaskAssetRecord[]> {
  return getDb().taskAsset.findMany({
    where: { taskId },
    select: { taskId: true, role: true, assetId: true },
  });
}

/** 列表页一次取回多条任务的槽位，避免每条任务查一次。 */
export async function listTaskAssetRecordsForTasks(
  taskIds: readonly string[],
): Promise<TaskAssetRecord[]> {
  if (taskIds.length === 0) return [];

  return getDb().taskAsset.findMany({
    where: { taskId: { in: [...taskIds] } },
    select: { taskId: true, role: true, assetId: true },
  });
}
