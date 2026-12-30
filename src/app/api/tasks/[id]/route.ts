/**
 * 任务详情（docs/prd/03-tasks.md 接口表）：读一处拿全，改只改草稿，删连成品图文件一起删。
 *
 * 页面本身在服务端直读模块渲染，这个接口给需要单独取数的客户端与验收脚本用；
 * 三个方法都认同一个 id，找不到任务就 404（`TASK_NOT_FOUND`）。
 */
import { logger } from "@/lib/logger";
import { okResponse, readJson, route } from "@/lib/http";
import { removeStorageFile } from "@/lib/storage";
import { requireUser } from "@/modules/auth/service";
import { getCopyDoc, getCopyJob } from "@/modules/copy/service";
import { findArtifactByRunRecord, listRunRecords } from "@/modules/pipeline/repo";
import { listRuns } from "@/modules/pipeline/service";
import { updateTaskParamsSchema } from "@/modules/task/schema";
import { getTask, reconfigureDraftTask, removeTask } from "@/modules/task/service";
import { getValidation } from "@/modules/validation/service";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

/**
 * 详情聚合：任务与素材槽位、最近一次执行（含成品图与进度）、五项自检与评审、配套文案。
 *
 * `run` 取 `runs[0]`（最新的那一版）：重做过几次也只认最后这一版，与页面的口径一致。
 */
export const GET = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;

  const [task, validation, runs, copy, copyJob] = await Promise.all([
    getTask(id),
    getValidation(id),
    listRuns(id),
    getCopyDoc(id),
    getCopyJob(id),
  ]);

  return okResponse({ task, validation, run: runs[0] ?? null, copy, copyJob });
});

/** 继续配置：只改草稿任务的参数与素材槽位，非草稿在服务层按 409 拒绝。 */
export const PATCH = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;

  const input = updateTaskParamsSchema.parse(await readJson(request));
  return okResponse({ task: await reconfigureDraftTask(id, input) });
});

/**
 * 删除任务：成品图文件在磁盘上，数据库的级联删不到它。
 *
 * 顺序是「先记 storage_key → 删行 → 删文件」：行删完就查不到文件路径了，
 * 反过来先删文件则可能留下指向空文件的任务。文件删失败只记日志 ——
 * 任务与文案已经从库里消失，这时报 500 反而让用户以为没删掉。
 */
export const DELETE = route(async (_request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;

  await getTask(id);

  const storageKeys = await artifactStorageKeysOf(id);
  await removeTask(id);

  for (const storageKey of storageKeys) {
    try {
      await removeStorageFile(storageKey);
    } catch (error) {
      logger.warn(`删除成品图文件失败：${storageKey}`, error);
    }
  }

  return okResponse({ taskId: id });
});

/** 一次任务可能执行过好几轮（重做），每一轮的成品图各有一份文件。 */
async function artifactStorageKeysOf(taskId: string): Promise<string[]> {
  const runs = await listRunRecords(taskId);
  const artifacts = await Promise.all(runs.map((run) => findArtifactByRunRecord(run.id)));
  return artifacts.flatMap((artifact) => (artifact ? [artifact.storageKey] : []));
}
