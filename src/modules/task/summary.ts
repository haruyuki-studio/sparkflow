/**
 * 任务摘要的文本拼装（docs/design/workbench.md §7.5 第 2 步右栏「任务摘要」）。
 *
 * 摘要行只描述已经定下来的东西：用途、比例与尺寸、材质质感、场景风格、素材名。
 * 缺的槽位写「—」而不是省略整行，让人一眼看出哪一格还没配。
 */
import {
  TASK_PURPOSE_LABELS,
  TASK_SCENE_STYLE_PURPOSES,
  type TaskAssetRole,
  type TaskPurpose,
} from "./schema";
import { requiredSlots } from "./slots";

export interface TaskSummaryInput {
  purpose: TaskPurpose;
  ratio: string;
  outputSize: string;
  material: string;
  sceneStyle?: string | null;
  assets: readonly { role: TaskAssetRole; name: string }[];
}

export interface TaskSummaryRow {
  label: string;
  value: string;
}

export function buildTaskSummaryRows(input: TaskSummaryInput): TaskSummaryRow[] {
  const rows: TaskSummaryRow[] = [
    { label: "用途", value: TASK_PURPOSE_LABELS[input.purpose] },
    { label: "比例 / 尺寸", value: `${input.ratio} · ${input.outputSize}` },
    { label: "材质质感", value: input.material },
  ];

  if (TASK_SCENE_STYLE_PURPOSES.includes(input.purpose) && input.sceneStyle) {
    rows.push({ label: "场景风格", value: input.sceneStyle });
  }

  rows.push({
    label: "素材",
    value: requiredSlots(input.purpose)
      .map((role) => input.assets.find((asset) => asset.role === role)?.name ?? "—")
      .join(" + "),
  });

  return rows;
}
