/**
 * 配套文案的业务操作（docs/prd/06-copy.md）。
 *
 * 五件事：入队、生成、读一份、写一份、列清单。
 * 生成只走 `gateway(role='copy')` 的文案 Agent，提示词取 Agent 绑定里那段；产物四块全部合规
 * 才入库，失败给可读原因、不留半份文案（MUST 2 / MUST 6）。
 *
 * 模型调用不在请求线程里发生（AGENTS.md 硬性规则 7）：`enqueueCopyDoc` 只排队，
 * `generateCopyDoc` 由 `./worker` 的循环调用。
 */
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { listAgentBindingViews } from "@/modules/agent-binding/service";
import { defaultPromptOf } from "@/modules/agent-binding/defaults";
import type { CopyClient } from "@/modules/gateway/copy";
import { readSettingValues } from "@/modules/setting/service";
import { getTask, listTasks, type TaskView } from "@/modules/task/service";
import type { CopyJobStatus } from "./constants";
import { generateDraft, readableError } from "./generate";
import { resolveCopyClient } from "./generator";
import { buildCopyMessages, type CopyTaskFacts } from "./prompt";
import {
  findCopyDocRecord,
  findCopyJobRecord,
  listCopyDocRecords,
  listCopyJobRecords,
  upsertCopyDocRecord,
  type CopyDocRecord,
  type CopyJobRecord,
} from "./repo";
import type { SaveCopyDocInput } from "./schema";
import { copyJobStore } from "./store";
import { copyAllText, copyBlocks, type CopyBlock } from "./text";

export type CopyDocView = CopyDocRecord;

/** 一条生成任务的样子：界面据此显示「生成中」或失败原因（MUST 6）。 */
export interface CopyJobView {
  status: CopyJobStatus;
  /** 失败时的可读原因；`pending` / `running` 时是 null。 */
  message: string | null;
}

/** 清单里的一条：任务的样子（缩略图、参数）+ 四块文案（可能还没生成出来）。 */
export interface CopyDocEntryView {
  taskId: string;
  title: string;
  purposeLabel: string;
  /** 已格式化好的参数短语，顺序固定；做标签直接铺开即可。 */
  params: string[];
  thumbnailUrl: string | null;
  updatedAt: string;
  /** 还没生成出文案时是 null —— 界面不能拿空值当半份文案渲染。 */
  doc: CopyDocRecord | null;
  /** 正在生成或上次生成失败时非 null；从没点过生成时是 null。 */
  job: CopyJobView | null;
  blocks: CopyBlock[];
  /** 「复制全部」的原文（四段，空行分隔）；没有文案时是空串。 */
  allText: string;
}

/**
 * 刚生成完的那一份：`doc` 一定在，调用方不用再判空；
 * `job` 也一定没有（生成已经跑完，队列记录删了）。
 */
export type CopyDocGeneratedView = Omit<CopyDocEntryView, "doc"> & { doc: CopyDocRecord };

export async function getCopyDoc(taskId: string): Promise<CopyDocView | null> {
  return findCopyDocRecord(taskId);
}

/** 最近一次文案生成的状态：详情页据此写清失败原因（PRD MUST 6）并给「重新生成」入口。 */
export async function getCopyJob(taskId: string): Promise<CopyJobView | null> {
  return toJobView((await findCopyJobRecord(taskId)) ?? undefined);
}

/** 手动编辑（docs/prd/06 MAY）：只有已完成的任务才有配套文案可改。 */
export async function saveCopyDoc(
  taskId: string,
  input: SaveCopyDocInput,
): Promise<CopyDocView> {
  const task = await getTask(taskId);
  if (task.status !== "done") {
    throw AppError.validationFailed("任务还没有完成，执行完成后再改文案", {
      code: "TASK_NOT_DONE",
      taskId,
      status: task.status,
    });
  }

  return upsertCopyDocRecord({ taskId, ...input });
}

function paramsOf(task: TaskView): string[] {
  const params: string[] = [];
  if (task.ratio) params.push(`比例 ${task.ratio}`);
  if (task.material) params.push(`材质 ${task.material}`);
  if (task.outputSize) params.push(`尺寸 ${task.outputSize}`);
  if (task.sceneStyle) params.push(`风格 ${task.sceneStyle}`);

  return params;
}

function messageOf(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const message = (error as { message?: unknown }).message;

  return typeof message === "string" ? message : null;
}

function jobViewOf(job: CopyJobRecord): CopyJobView {
  return { status: job.status, message: messageOf(job.error) };
}

function toJobView(job: CopyJobRecord | undefined): CopyJobView | null {
  return job ? jobViewOf(job) : null;
}

function toEntryView(
  task: TaskView,
  doc: CopyDocRecord | undefined,
  job: CopyJobRecord | undefined,
): CopyDocEntryView {
  return {
    taskId: task.id,
    title: task.title,
    purposeLabel: task.purposeLabel,
    params: paramsOf(task),
    thumbnailUrl: task.assets.find((asset) => asset.imageUrl)?.imageUrl ?? null,
    updatedAt: task.updatedAt,
    doc: doc ?? null,
    job: toJobView(job),
    blocks: doc ? copyBlocks(doc) : [],
    allText: doc ? copyAllText(doc) : "",
  };
}

/**
 * 已完成任务的文案清单（docs/prd/06 MUST 4：只列 `status='done'`；SHOULD：按任务最近改动倒序）。
 *
 * 顺序直接沿用任务列表的顺序，不再排一次。带文案或正在生成/上次生成失败的任务都进清单 ——
 * 否则刚点完「生成文案」的任务会从页面上消失，用户看不到它在跑。
 */
export async function listCopyDocEntries(): Promise<CopyDocEntryView[]> {
  const [tasks, docs, jobs] = await Promise.all([
    listTasks({ status: "done" }),
    listCopyDocRecords(),
    listCopyJobRecords(),
  ]);
  const docByTask = new Map(docs.map((doc) => [doc.taskId, doc]));
  const jobByTask = new Map(jobs.map((job) => [job.taskId, job]));

  return tasks.flatMap((task) => {
    const doc = docByTask.get(task.id);
    const job = jobByTask.get(task.id);
    return doc || job ? [toEntryView(task, doc, job)] : [];
  });
}

/** 交给模型的只有任务事实与素材名；参数缺了就跳过那一行。 */
function factsOf(task: TaskView): CopyTaskFacts {
  return {
    title: task.title,
    purposeLabel: task.purposeLabel,
    ratio: task.ratio ?? "",
    material: task.material ?? "",
    outputSize: task.outputSize ?? "",
    sceneStyle: task.sceneStyle ?? "",
    assetNames: task.assets.map((asset) => asset.name),
  };
}

export interface GenerateCopyDocOptions {
  /** 用例注入的客户端；不给就按环境与网关配置取。 */
  client?: CopyClient;
  /** 覆盖生成适配器：用例用它断言「网关没配置」这条可读原因。 */
  adapter?: "real" | "mock";
  fetchImpl?: typeof fetch;
}

/**
 * 生成一份文案（docs/prd/06 接口：POST /api/tasks/[id]/copy-doc）。
 *
 * 幂等：任务已有文案时按新一轮生成覆盖（同一任务只留一份）。
 * 任务还没走完执行链路时不生成 —— 文案是成品图的配套，图和参数还没定就先写文案没意义。
 *
 * 只有 worker 调它（AGENTS.md 硬性规则 7）；请求线程走 `enqueueCopyDoc`。
 */
export async function generateCopyDoc(
  taskId: string,
  options: GenerateCopyDocOptions = {},
): Promise<CopyDocGeneratedView> {
  const task = await getTask(taskId);
  if (task.status !== "done") {
    throw AppError.validationFailed("任务还没有完成，执行完成后再生成文案", {
      code: "TASK_NOT_DONE",
      taskId,
      status: task.status,
    });
  }

  // 取客户端这一步也会抛 `StageError`（网关没配置），同样要翻成可读的 `AppError`，
  // 否则界面拿到的是「服务器内部错误」（MUST 6）。
  let client: CopyClient;
  try {
    client = await resolveCopyClient(options);
  } catch (error) {
    throw readableError(error);
  }

  const bindings = await listAgentBindingViews();
  const binding = bindings.find((view) => view.role === "copy");
  // 没建过绑定时 `prompt` 是空串，要回落到缺省提示词，不能让模型收到空指令。
  const agentPrompt = binding?.prompt || defaultPromptOf("copy");

  const { draft, notes } = await generateDraft(
    client,
    buildCopyMessages(factsOf(task), agentPrompt),
  );
  if (notes.length > 0) logger.info("文案按规则修正后入库", { taskId, notes });

  const doc = await upsertCopyDocRecord({ taskId, ...draft });

  return { ...toEntryView(task, doc, undefined), doc };
}

/**
 * 入队一次生成（docs/prd/06 接口：POST /api/tasks/[id]/copy-doc 的请求侧动作）。
 *
 * 这里只写一行 `copy_job` 就返回：真正的模型调用在 `./worker` 里（AGENTS.md 硬性规则 7）。
 * 同一任务重复点不会排队第二份：已排着或正在跑的返回当前那条。
 */
export async function enqueueCopyDoc(taskId: string): Promise<CopyJobView> {
  const task = await getTask(taskId);
  if (task.status !== "done") {
    throw AppError.validationFailed("任务还没有完成，执行完成后再生成文案", {
      code: "TASK_NOT_DONE",
      taskId,
      status: task.status,
    });
  }

  return jobViewOf(await copyJobStore.enqueue(taskId, new Date()));
}

/**
 * 任务完成后自动生成（docs/prd/06 MUST 5）：`autoCopy` 关闭时什么都不做。
 *
 * 这是给执行链路用的接缝：worker 把任务推进到 `done` 之后调用它。这里同样只入队，
 * 不在执行链路的循环里再调一次模型；失败不让任务失败（文案是附加产物），异常吞成日志。
 */
export async function generateCopyDocIfEnabled(taskId: string): Promise<CopyJobView | null> {
  const values = await readSettingValues();
  if (values.autoCopy === false) return null;

  try {
    return await enqueueCopyDoc(taskId);
  } catch (error) {
    logger.warn("任务完成后的文案没能入队，等用户手动生成", {
      taskId,
      reason: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
