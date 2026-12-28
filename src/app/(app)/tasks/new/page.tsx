import { notFound } from "next/navigation";

import { TaskWizard } from "@/components/tasks/wizard";
import type { WizardAsset, WizardDefaults, WizardRule } from "@/components/tasks/wizard-types";
import { isAppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { firstValues } from "@/lib/search-params";
import { listAssets } from "@/modules/asset/service";
import { listSettings } from "@/modules/setting/service";
import {
  TASK_MATERIALS,
  TASK_OUTPUT_SIZES,
  TASK_PARAM_DEFAULTS,
  TASK_PURPOSES,
  TASK_RATIOS,
  type TaskMaterial,
  type TaskOutputSize,
  type TaskRatio,
} from "@/modules/task/schema";
import { getTask, type TaskView } from "@/modules/task/service";

/**
 * 新建任务向导（`docs/design/workbench.md` §7.5）。
 *
 * 页面只负责取数：素材库的素材、设置页的默认参数与通用规则开关、`?task=` 的任务。
 * 交互全在客户端组件里，服务端不保存任何中间态。
 *
 * 地址参数：
 * - `purpose` / `asset`：素材库跳过来时预选用途与素材（`docs/prd/02-library.md` 的跳转契约）。
 * - `task`：创建成功后由向导 `router.replace` 写回，用来渲染第 3 步；任务不存在就 404。
 */
export const dynamic = "force-dynamic";

/** 设置里的默认参数是自由文本，落进选择项前必须对得上枚举，否则退回代码默认值。 */
function pickOption<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === "string" && (options as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export default async function NewTaskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = firstValues(await searchParams);
  const [assets, settings] = await Promise.all([listAssets(), listSettings()]);

  let task: TaskView | null = null;
  if (params.task) {
    try {
      task = await getTask(params.task);
    } catch (error) {
      // 只有「任务不存在」翻成 404；数据库不可达等故障必须照常抛出并留日志，
      // 否则真实故障被伪装成 404，日志里也没有痕迹。
      if (isAppError(error) && error.details?.code === "TASK_NOT_FOUND") notFound();
      logger.error("读取任务失败", { taskId: params.task, error });
      throw error;
    }
  }

  const values = Object.fromEntries(settings.map((setting) => [setting.key, setting.value]));
  const defaults: WizardDefaults = {
    ratio: pickOption<TaskRatio>(values.ratio, TASK_RATIOS, TASK_PARAM_DEFAULTS.ratio),
    material: pickOption<TaskMaterial>(values.material, TASK_MATERIALS, TASK_PARAM_DEFAULTS.material),
    outputSize: pickOption<TaskOutputSize>(
      values.outputSize,
      TASK_OUTPUT_SIZES,
      TASK_PARAM_DEFAULTS.outputSize,
    ),
  };
  const rules: WizardRule[] = settings
    .filter((setting) => setting.group === "rule")
    .map((setting) => ({ label: setting.label, on: Boolean(setting.value) }));
  const wizardAssets: WizardAsset[] = assets.map((asset) => ({
    id: asset.id,
    name: asset.name,
    // 素材类型在库里是字符串，取值集合由 `ASSET_KINDS` 保证；向导按槽位名对齐。
    kind: asset.kind as WizardAsset["kind"],
    kindLabel: asset.kindLabel,
    imageUrl: asset.imageUrl,
  }));

  return (
    <div className="mx-auto w-full max-w-[1120px] space-y-6">
      <h1 className="sr-only">新建任务</h1>
      <TaskWizard
        assets={wizardAssets}
        defaults={defaults}
        rules={rules}
        initialPurpose={TASK_PURPOSES.find((value) => value === params.purpose)}
        initialAssetId={params.asset}
        task={task}
      />
    </div>
  );
}
