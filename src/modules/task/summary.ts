/**
 * 任务摘要的文本拼装（docs/design/workbench.md §7.5 第 2 步右栏「任务摘要」）。
 *
 * 摘要行只描述已经定下来的东西：用途、比例与尺寸、材质质感、品类、承载物、场景风格、素材名。
 * 缺的槽位写「—」而不是省略整行，让人一眼看出哪一格还没配。
 */
import {
  TASK_PURPOSE_LABELS,
  TASK_SCENE_STYLE_PURPOSES,
  type TaskAssetRole,
  type TaskPurpose,
  outputSizeTextOf,
} from "./schema";
import { requiredSlots } from "./slots";

export interface TaskSummaryInput {
  purpose: TaskPurpose;
  ratio: string;
  outputSize: string;
  material: string;
  sceneStyle?: string | null;
  category?: string | null;
  surface?: string | null;
  assets: readonly { role: TaskAssetRole; name: string }[];
}

export interface TaskSummaryRow {
  label: string;
  value: string;
}

export function buildTaskSummaryRows(input: TaskSummaryInput): TaskSummaryRow[] {
  const rows: TaskSummaryRow[] = [
    { label: "用途", value: TASK_PURPOSE_LABELS[input.purpose] },
    // 像素直写的尺寸在这里统一转成可读写法（F-08）：摘要、详情页与列表都用同一个口径。
    { label: "比例 / 尺寸", value: `${input.ratio} · ${outputSizeTextOf(input.outputSize) || "—"}` },
    { label: "材质质感", value: input.material },
    { label: "品类", value: input.category ?? "—" },
  ];

  // 承载物与场景风格是同一组用途：其余用途的成品里没有「铺在哪」这件事，整行不出现。
  if (TASK_SCENE_STYLE_PURPOSES.includes(input.purpose)) {
    rows.push({ label: "承载物", value: input.surface ?? "—" });
    if (input.sceneStyle) rows.push({ label: "场景风格", value: input.sceneStyle });
  }

  // 一格可以有多张素材（F-04 批量提交）：同格的名字用顿号连起来，格与格之间仍用加号。
  rows.push({
    label: "素材",
    value: requiredSlots(input.purpose)
      .map((role) => {
        const names = input.assets
          .filter((asset) => asset.role === role)
          .map((asset) => asset.name);
        return names.length > 0 ? names.join("、") : "—";
      })
      .join(" + "),
  });

  return rows;
}
