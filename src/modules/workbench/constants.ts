/**
 * 工作台的界面文案与统计口径（docs/prd/01-workbench.md）。
 *
 * 文案与统计项集中一份：改说法、加一项统计只改这里，不在页面与组件里散写
 * （AGENTS.md 硬性规则 1）。
 */

export const WORKBENCH_COPY = {
  eyebrow: "工作台",
  title: "今天要处理哪张图？",
  purposesTitle: "选一个用途开始",
  reviewTitle: "待校验",
  /** 待校验列的任务行右端动作。 */
  reviewAction: "去校验",
  reviewEmpty: "没有待校验的任务，跑完一个任务后这里会出现",
  runningTitle: "进行中",
  runningEmpty: "没有进行中的任务，新建一个任务就会出现在这里",
  recentTitle: "最近成品",
  recentAll: "全部文案 →",
  recentEmpty: "还没有成品，完成一个任务后这里会出现",
  /** warning 语义的固定提示，受功能开关 `promoNotice` 控制。 */
  promoNotice: "主图与详情图可按活动替换；SKU 锁定时段规格图不可替换",
} as const;

/** 一项统计：数字本身由 `buildWorkbenchStats` 从任务与素材的同一份查询结果算出来。 */
export interface WorkbenchStatDef {
  key: "review" | "running" | "assets" | "done";
  label: string;
  /** 点统计块跳到对应筛选后的列表（docs/prd/01 MAY）。 */
  href: string;
}

/** 顺序即页面上的排列顺序，也是统计块与筛选入口一一对应的依据。 */
export const WORKBENCH_STATS: readonly WorkbenchStatDef[] = [
  { key: "review", label: "待校验", href: "/tasks?status=review" },
  { key: "running", label: "进行中", href: "/tasks?status=running" },
  { key: "assets", label: "素材", href: "/library" },
  { key: "done", label: "已完成", href: "/tasks?status=done" },
];

export type WorkbenchStatKey = WorkbenchStatDef["key"];

/** 最近成品最多几张（docs/prd/01「取 status = done 最近的 8 个任务」）。 */
export const WORKBENCH_RECENT_LIMIT = 8;

/** 快捷卡跳到的新建任务向导入口；`purpose` 与素材库跳转共用同一个 query 契约（MKACG-1069 AC-1）。 */
export const NEW_TASK_WITH_PURPOSE_HREF = "/tasks/new?purpose=";
