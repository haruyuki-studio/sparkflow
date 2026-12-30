/**
 * 任务的业务操作。
 *
 * 建任务时把用途、素材槽位与五项参数一次固化（docs/prd/03-tasks.md MUST 4），
 * 之后只有草稿任务能通过「继续配置」再改（`reconfigureDraftTask`）。
 * 素材槽位在这里校验：槽位要配齐，且每格素材的类型必须与槽位一致。
 */
import { AppError } from "@/lib/errors";
import { getAsset, listAssets } from "@/modules/asset/service";
import { buildTaskDraft, type TaskAssetFacts } from "./draft";
import {
  createTaskWithAssetsRecord,
  createTasksWithAssetsRecord,
  deleteTaskRecord,
  findTaskRecord,
  listTaskAssetRecords,
  listTaskAssetRecordsForTasks,
  listTaskRecords,
  updateTaskStatusRecord,
  updateTaskWithAssetsRecord,
  type TaskAssetRecord,
  type TaskRecord,
} from "./repo";
import {
  TASK_BATCH_MAX_ASSETS,
  TASK_BATCH_PURPOSES,
  TASK_PURPOSE_LABELS,
  TASK_SCENE_STYLE_PURPOSES,
  TASK_STATUS_LABELS,
  type CreateTaskBatchInput,
  type CreateTaskInput,
  type ListTasksQuery,
  type TaskAssetRole,
  type TaskPurpose,
  type TaskStatus,
  type UpdateTaskParamsInput,
} from "./schema";
import { assertSlotRefs, purposeRequirementMessage, requiredSlots } from "./slots";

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
 * 核对一组槽位：先看配不配齐（AC-03-3 的提示语点名用途与所需素材），再逐张核对素材类型。
 * 建任务与「继续配置」共用这一遍 —— 换素材时两个入口的规则必须一样。
 */
interface ResolvedAsset extends TaskAssetFacts {
  imageUrl: string | null;
}

async function resolveAssetFacts(
  purpose: TaskPurpose,
  assetIds: readonly { role: TaskAssetRole; assetId: string }[],
): Promise<ResolvedAsset[]> {
  assertSlotRefs(purpose, assetIds);

  return Promise.all(
    assetIds.map(async (ref) => {
      const asset = await getAsset(ref.assetId);
      if (asset.kind !== ref.role) {
        throw AppError.validationFailed(
          `${purposeRequirementMessage(purpose)}，${asset.name} 是${asset.kindLabel}`,
          {
            code: "TASK_ASSET_KIND_MISMATCH",
            purpose,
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
}

function assetViewsOf(facts: readonly ResolvedAsset[]): TaskAssetView[] {
  return facts.map(({ role, assetId, name, imageUrl }) => ({ role, assetId, name, imageUrl }));
}

/**
 * 建任务前的共用准备：核对槽位与素材类型，再把标题与参数固化成草稿。
 *
 * 单条创建与批量提交都走这一遍 —— 校验、槽位推导、标题派生只有一份。
 */
async function prepareTask(input: CreateTaskInput) {
  const facts = await resolveAssetFacts(input.purpose, input.assetIds);
  return { draft: buildTaskDraft(input, facts), refs: input.assetIds, facts };
}

/** 建任务草稿：槽位与素材类型都过了，才把标题与参数固化进任务行。 */
export async function createTask(input: CreateTaskInput): Promise<TaskView> {
  const { draft, refs, facts } = await prepareTask(input);
  const record = await createTaskWithAssetsRecord(draft, refs);
  return toTaskView(record, assetViewsOf(facts));
}

/**
 * 批量提交（F-04）：一次 N 张同类素材 → N 个参数相同的任务。
 *
 * 每张素材都走单条创建的同一条准备路径（`prepareTask`），所以槽位推导、素材类型核对与
 * 标题派生与单条创建完全一致；N 条任务在同一个事务里写库，任一条失败整体回滚（AC-F04-3）。
 * 贴图合成有两个槽位，批量的组合口径未定，这里直接拒绝。
 */
export async function createTaskBatch(input: CreateTaskBatchInput): Promise<TaskView[]> {
  if (!TASK_BATCH_PURPOSES.includes(input.purpose)) {
    throw AppError.validationFailed("贴图合成有两个槽位，批量的组合口径未定", {
      code: "TASK_BATCH_PURPOSE_UNSUPPORTED",
      purpose: input.purpose,
      supported: TASK_BATCH_PURPOSES,
    });
  }

  const assetIds = [...new Set(input.assetIds)];
  if (assetIds.length === 0) {
    throw AppError.validationFailed("至少选一张素材", { code: "TASK_BATCH_ASSETS_EMPTY" });
  }
  if (assetIds.length > TASK_BATCH_MAX_ASSETS) {
    throw AppError.validationFailed(`一次最多提交 ${TASK_BATCH_MAX_ASSETS} 张素材`, {
      code: "TASK_BATCH_ASSETS_TOO_MANY",
      max: TASK_BATCH_MAX_ASSETS,
      count: assetIds.length,
    });
  }

  // 批量只支持单槽位用途：每张素材占同一格，其余参数原样复制给每一张。
  const [role] = requiredSlots(input.purpose);
  const prepared = await Promise.all(
    assetIds.map((assetId) => prepareTask({ ...input, assetIds: [{ role, assetId }] })),
  );

  const records = await createTasksWithAssetsRecord(
    prepared.map(({ draft, refs }) => ({ draft, refs })),
  );

  return records.map((record, index) => toTaskView(record, assetViewsOf(prepared[index].facts)));
}

/**
 * 「继续配置」：草稿任务的参数与槽位还能改（docs/prd/03-tasks.md 接口表 PATCH）。
 *
 * 只认 draft：任务一开始执行，参数就固化了（MUST 4、MUST NOT 1）。用途在建立时定下、
 * 这里不改；标题按用途与新槽位重新派生，免得标题与槽位说的不是一回事。
 */
export async function reconfigureDraftTask(
  id: string,
  input: UpdateTaskParamsInput,
): Promise<TaskView> {
  const task = await getTask(id);
  const purpose = task.purpose as TaskPurpose;

  if (task.status !== "draft") {
    throw new AppError("CONFLICT", "任务已经开始执行，参数不能再改", {
      details: { code: "TASK_NOT_DRAFT", taskStatus: task.status },
    });
  }

  if (input.sceneStyle && !TASK_SCENE_STYLE_PURPOSES.includes(purpose)) {
    throw AppError.validationFailed("这个用途没有场景风格参数", {
      code: "TASK_SCENE_STYLE_NOT_APPLICABLE",
      purpose,
    });
  }

  if (input.surface && !TASK_SCENE_STYLE_PURPOSES.includes(purpose)) {
    throw AppError.validationFailed("这个用途没有承载物参数", {
      code: "TASK_SURFACE_NOT_APPLICABLE",
      purpose,
    });
  }

  const assetIds = input.assetIds ?? task.assets.map(({ role, assetId }) => ({ role, assetId }));
  const facts = await resolveAssetFacts(purpose, assetIds);
  const record = await updateTaskWithAssetsRecord(
    id,
    buildTaskDraft({ ...input, purpose, assetIds }, facts),
    assetIds,
  );
  return toTaskView(record, assetViewsOf(facts));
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
