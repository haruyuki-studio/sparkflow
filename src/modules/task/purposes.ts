/**
 * 用途词汇（docs/prd/00-overview.md 第 2 节、docs/design/workbench.md §7.5）。
 *
 * 单独成文件是为了断开循环依赖：素材模块要按用途写主操作文案，任务模块又要拿素材类型
 * 做槽位，两边都引对方的 `schema.ts` 就成环，模块初始化时会拿到 `undefined`
 * （`pnpm test` 里表现为 `Cannot read properties of undefined (reading 'compose')`）。
 * 这里只登记「有哪几个用途、各叫什么」，不引任何其它模块，两边都能安全地引。
 */
export const TASK_PURPOSES = ["compose", "white", "seamless", "scene"] as const;
export type TaskPurpose = (typeof TASK_PURPOSES)[number];

export const TASK_PURPOSE_LABELS: Record<TaskPurpose, string> = {
  compose: "贴图合成",
  white: "白底处理",
  seamless: "四方连续",
  scene: "生成场景",
};

/** 用途卡上的一句话说明（docs/design/workbench.md §7.5 第 1 步）。 */
export const TASK_PURPOSE_DESCRIPTIONS: Record<TaskPurpose, string> = {
  compose: "把图案贴到场景底图，匹配透视、垂坠与光影",
  white: "抹除原有印花、杂物与水印，保留织物肌理",
  seamless: "生成可无缝平铺的材质图，肌理均匀柔和",
  scene: "按图案风格生成餐桌 / 餐边柜 / 书桌场景",
};

/** 用途卡上的标记：贴图合成是最高频的用途（docs/prd/00-overview.md 第 2 节）。 */
export const TASK_PURPOSE_TAGS: Partial<Record<TaskPurpose, string>> = {
  compose: "最高频",
};
