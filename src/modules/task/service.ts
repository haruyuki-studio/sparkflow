/**
 * 任务的业务操作。
 *
 * 建任务时把用途、素材槽位与五项参数一次固化（docs/prd/03-tasks.md MUST 4），
 * 之后没有改参数的入口。素材槽位在这里校验：槽位要配齐，且每格素材的类型必须与槽位一致。
 */
import { AppError } from "@/lib/errors";
import { getAsset, listAssets } from "@/modules/asset/service";
import { buildTaskDraft } from "./draft";
import {
  createTaskWithAssetsRecord,
  deleteTaskRecord,
  findTaskRecord,
  listTaskAssetRecords,
  listTaskAssetRecordsForTasks,
  listTaskRecords,
  updateTaskStatusRecord,
  type TaskAssetRecord,
  type TaskRecord,
} from "./repo";
import {
  TASK_PURPOSE_LABELS,
  TASK_STATUS_LABELS,
  type CreateTaskInput,
  type ListTasksQuery,
  type TaskAssetRole,
  type TaskPurpose,
  type TaskStatus,
} from "./schema";
import { assertSlotRefs, purposeRequirementMessage } from "./slots";

export interface TaskAssetView {
  role: TaskAssetRole;
  assetId: string;
  name: string;
  /** 预览地址，来自素材模块的 `AssetView.imageUrl`；素材行没了就是 null，卡片留白。 */
  imageUrl: string | null;
}

export interface TaskView extends Omit<TaskRecord, "createdAt" | "updatedAt"> {
  purposeLabel: string;
  statusLabel: string;
  createdAt: string;
  updatedAt: string;
  /** 槽位与素材名，任务详情与摘要要回看素材（docs/prd/03-tasks.md MUST 6）。 */
  assets: TaskAssetView[];
}

export function toTaskView(record: TaskRecord, assets: TaskAssetView[] = []): TaskView {
  return {
    ...record,
    purposeLabel: TASK_PURPOSE_LABELS[record.purpose as TaskPurpose] ?? record.purpose,
    statusLabel: TASK_STATUS_LABELS[record.status as TaskStatus] ?? record.status,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    assets,
  };
}

interface AssetFacts {
  name: string;
  kind: string;
  kindLabel: string;
  imageUrl: string;
}

async function assetFactsById(): Promise<Map<string, AssetFacts>> {
  const assets = await listAssets();
  return new Map(
    assets.map((asset) => [
      asset.id,
      {
        name: asset.name,
        kind: asset.kind,
        kindLabel: asset.kindLabel,
        imageUrl: asset.imageUrl,
      },
    ]),
  );
}

function toAssetViews(
  refs: readonly TaskAssetRecord[],
  facts: Map<string, AssetFacts>,
): TaskAssetView[] {
  return refs.map((ref) => ({
    role: ref.role as TaskAssetRole,
    assetId: ref.assetId,
    name: facts.get(ref.assetId)?.name ?? "—",
    imageUrl: facts.get(ref.assetId)?.imageUrl ?? null,
  }));
}

export async function listTasks(query: ListTasksQuery = {}): Promise<TaskView[]> {
  const records = await listTaskRecords(query);
  if (records.length === 0) return [];

  const [refs, facts] = await Promise.all([
    listTaskAssetRecordsForTasks(records.map((record) => record.id)),
    assetFactsById(),
  ]);

  return records.map((record) =>
    toTaskView(
      record,
      toAssetViews(
        refs.filter((ref) => ref.taskId === record.id),
        facts,
      ),
    ),
  );
}

export async function getTask(id: string): Promise<TaskView> {
  const record = await findTaskRecord(id);
  if (!record) {
    throw AppError.notFound("任务不存在", { code: "TASK_NOT_FOUND", id });
  }

  const [refs, facts] = await Promise.all([listTaskAssetRecords(id), assetFactsById()]);
  return toTaskView(record, toAssetViews(refs, facts));
}

/**
 * 建任务草稿。
 *
 * 先校验槽位配不配齐（AC-03-3 的提示语点名用途与所需素材），再逐张核对素材类型，
 * 最后把标题与参数固化进任务行 —— 三步都过了才落库。
 */
export async function createTask(input: CreateTaskInput): Promise<TaskView> {
  assertSlotRefs(input.purpose, input.assetIds);

  const facts = await Promise.all(
    input.assetIds.map(async (ref) => {
      const asset = await getAsset(ref.assetId);
      if (asset.kind !== ref.role) {
        throw AppError.validationFailed(
          `${purposeRequirementMessage(input.purpose)}，${asset.name} 是${asset.kindLabel}`,
          {
            code: "TASK_ASSET_KIND_MISMATCH",
            purpose: input.purpose,
            role: ref.role,
            assetId: ref.assetId,
            kind: asset.kind,
          },
        );
      }
      return {
        role: ref.role,
        assetId: asset.id,
        name: asset.name,
        kind: asset.kind,
        imageUrl: asset.imageUrl,
      };
    }),
  );

  const record = await createTaskWithAssetsRecord(buildTaskDraft(input, facts), input.assetIds);
  return toTaskView(
    record,
    facts.map(({ role, assetId, name, imageUrl }) => ({ role, assetId, name, imageUrl })),
  );
}

/**
 * 改任务状态。任务状态由执行派生（docs/prd/00-overview.md 第 7 节、PRD MUST NOT），
 * 所以唯一的调用方是执行 worker：阶段出结果它跟着变，界面不直接写这个字段。
 */
export async function setTaskStatus(id: string, status: TaskStatus): Promise<TaskView> {
  return toTaskView(await updateTaskStatusRecord(id, status));
}

export async function removeTask(id: string): Promise<void> {
  await getTask(id);
  await deleteTaskRecord(id);
}

/**
 * 读任务的素材槽位。执行 worker 建提示词时按角色取素材（`docs/prd/04-pipeline.md`），
 * 它只需要 id，不必带素材名，所以这里给的是关联行本身。
 */
export async function listTaskAssets(taskId: string): Promise<TaskAssetRecord[]> {
  return listTaskAssetRecords(taskId);
}
