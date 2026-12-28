/**
 * 设置项的登记表（docs/prd/07-settings.md「通用规则 / 功能开关 / 默认参数」）。
 *
 * 键、名称、默认值与 PRD 表格逐字一致：这张表就是那份表格的代码形态，
 * 读取方只认这里的键，界面按 `group` 分面板渲染。
 */
export type SettingKind = "boolean" | "text";

export type SettingGroup = "rule" | "feature" | "param";

export interface SettingEntry {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly kind: SettingKind;
  readonly defaultValue: boolean | string;
  readonly group: SettingGroup;
}

export const SETTINGS = [
  {
    key: "type",
    label: "素材类型区分",
    description: "图案源图、场景底图、白底底图分开管理，不混用。",
    kind: "boolean",
    defaultValue: true,
    group: "rule",
  },
  {
    key: "compose",
    label: "贴图标准",
    description: "匹配透视、布料垂坠与光影，不扭曲物体结构，图案不浮在表面。",
    kind: "boolean",
    defaultValue: true,
    group: "rule",
  },
  {
    key: "seamless",
    label: "四方连续要求",
    description: "拼接无缝，肌理均匀柔和，少用强破碎肌理笔刷。",
    kind: "boolean",
    defaultValue: true,
    group: "rule",
  },
  {
    key: "white",
    label: "修底图",
    description: "去水印、去印花、去杂物，转纯白底时保留织物纹理与褶皱。",
    kind: "boolean",
    defaultValue: true,
    group: "rule",
  },
  {
    key: "size",
    label: "构图规格",
    description: "8K 高清放大、4:3 / 3:4 竖版场景图，多图统一风格与光影。",
    kind: "boolean",
    defaultValue: true,
    group: "rule",
  },
  {
    key: "deliver",
    label: "交付",
    description: "优先单文件成品图，可后续合成长图。",
    kind: "boolean",
    defaultValue: true,
    group: "rule",
  },
  {
    key: "review",
    label: "评审模式",
    description: "以专业建模 / 电商视觉设计师视角指出拼接、光影、透视、肌理缺陷。",
    kind: "boolean",
    defaultValue: true,
    group: "rule",
  },
  {
    key: "promoNotice",
    label: "大促提醒条",
    description: "工作台底部的提示条。",
    kind: "boolean",
    defaultValue: true,
    group: "feature",
  },
  {
    key: "autoCopy",
    label: "完成后自动生成文案",
    description: "任务进入 done 后自动生成一次配套文案。",
    kind: "boolean",
    defaultValue: true,
    group: "feature",
  },
  {
    key: "reviewMode",
    label: "默认开启评审模式",
    description: "新任务与新执行的评审默认值。",
    kind: "boolean",
    defaultValue: true,
    group: "feature",
  },
  {
    key: "ratio",
    label: "默认比例",
    description: "新建任务时预填，创建后不回溯已存在的任务。",
    kind: "text",
    defaultValue: "4:3",
    group: "param",
  },
  {
    key: "material",
    label: "默认材质",
    description: "新建任务时预填，创建后不回溯已存在的任务。",
    kind: "text",
    defaultValue: "TPU",
    group: "param",
  },
  {
    key: "outputSize",
    label: "默认尺寸",
    description: "新建任务时预填，创建后不回溯已存在的任务。",
    kind: "text",
    defaultValue: "8K",
    group: "param",
  },
] as const satisfies readonly SettingEntry[];

export type SettingKey = (typeof SETTINGS)[number]["key"];

export const SETTING_KEYS = SETTINGS.map((entry) => entry.key) as [SettingKey, ...SettingKey[]];

export function findSetting(key: string): SettingEntry | undefined {
  return SETTINGS.find((entry) => entry.key === key);
}
