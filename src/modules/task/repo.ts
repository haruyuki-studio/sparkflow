/**
 * 任务与任务素材的持久化（docs/prd/00-overview.md 第 7 节 `task`、`task_asset`）。
 */
import { getDb } from "@/lib/db";
import type { CreateTaskInput } from "./schema";

export interface TaskRecord {
  id: string;
  title: string;
  purpose: string;
  status: string;
  ratio: string | null;
  material: string | null;
  outputSize: string | null;
  sceneStyle: string | null;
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
  unifyLight: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function listTaskRecords(status?: string): Promise<TaskRecord[]> {
  return getDb().task.findMany({
    where: status ? { status } : undefined,
    select: TASK_SELECT,
    orderBy: { createdAt: "desc" },
  });
}

export async function findTaskRecord(id: string): Promise<TaskRecord | null> {
  return getDb().task.findUnique({ where: { id }, select: TASK_SELECT });
}

export async function createTaskRecord(input: CreateTaskInput): Promise<TaskRecord> {
  return getDb().task.create({ data: input, select: TASK_SELECT });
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

/** 一个任务每种角色最多一份素材（`task_asset` 以 `task_id + role` 为主键）。 */
export async function upsertTaskAssetRecord(input: TaskAssetRecord): Promise<void> {
  await getDb().taskAsset.upsert({
    where: { taskId_role: { taskId: input.taskId, role: input.role } },
    create: input,
    update: { assetId: input.assetId },
  });
}

export async function listTaskAssetRecords(taskId: string): Promise<TaskAssetRecord[]> {
  return getDb().taskAsset.findMany({
    where: { taskId },
    select: { taskId: true, role: true, assetId: true },
  });
}
