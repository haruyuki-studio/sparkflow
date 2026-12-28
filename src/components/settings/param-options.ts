/**
 * 默认参数三项（比例 / 材质 / 尺寸）的下拉选项（docs/prd/07-settings.md「页面结构」第 6 项）。
 *
 * 取值直接来自任务参数枚举，不在设置页另写一份：设置里存的就是新建任务预填的值，
 * 两处各写一份必然漂移。名称与原型设置页一致（4:3 横版 / 3:4 竖版 / 1:1 方图）。
 */
import {
  TASK_MATERIALS,
  TASK_OUTPUT_SIZES,
  TASK_RATIOS,
  type TaskRatio,
} from "@/modules/task/schema";

export interface ParamOption {
  readonly value: string;
  readonly label: string;
}

/**
 * 比例的说明按取值给，不按下标配：枚举顺序一调整，按下标配的标签就会错位到别的比例上。
 * 键是 `TaskRatio`，少写或多写一项都会被类型检查拦住。
 */
const RATIO_LABELS: Record<TaskRatio, string> = {
  "4:3": "4:3 横版",
  "3:4": "3:4 竖版",
  "1:1": "1:1 方图",
};

/**
 * 键是设置项 key（`src/modules/setting/registry.ts` 的 `SettingKey`）；视图里的 key 是宽类型 string，
 * 所以这里用字符串索引，查不到就按自由文本处理。
 */
export const PARAM_OPTIONS: Readonly<Record<string, readonly ParamOption[] | undefined>> = {
  ratio: TASK_RATIOS.map((value) => ({ value, label: RATIO_LABELS[value] })),
  material: TASK_MATERIALS.map((value) => ({ value, label: value })),
  outputSize: TASK_OUTPUT_SIZES.map((value) => ({ value, label: value })),
};

/**
 * 下拉的选项清单：如果库里存着一个不在枚举里的旧值（历史自由文本），
 * 把它原样补进选项，免得下拉显示空白、用户以为设置丢了。
 */
export function paramOptions(key: string, current: string): readonly ParamOption[] {
  const options = PARAM_OPTIONS[key];
  if (!options) return [];
  if (options.some((option) => option.value === current)) return options;
  return [...options, { value: current, label: current }];
}
