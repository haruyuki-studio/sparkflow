/**
 * 任务详情的展示侧换算：底部动作、接缝条、删除确认、成品图比例（`docs/prd/03-tasks.md`、05-validation）。
 *
 * 判定结果本身由校验模块给（`ValidationView`），这里不重算任何数值：接缝落差的数字与
 * 「通过 / 未通过」直接取接口给的 `display`，只补「没有结果时怎么写」这一种态（AC-05-8：
 * 界面按「未判定」显示，绝不伪造通过）。这么切是因为组件只该决定「铺成什么样」，
 * 规则放进纯函数才守得住单测（AC-3 要求覆盖底部动作、接缝条与删除确认三处）。
 */
import type { PillTone } from "./Pill";

/**
 * 状态徽章的语气：任务状态 → Pill 色调（详情页与向导第 3 步共用一张表，AC-D-1 不写颜色字面值）。
 *
 * 不在组件里散着写三元表达式：状态多一档时只改这里一处。
 */
export function statusPillTone(status: string): PillTone {
  switch (status) {
    case "draft":
    case "running":
    case "review":
    case "done":
      return status;
    case "failed":
      return "bad";
    default:
      return "neutral";
  }
}

export type DetailActionId =
  | "start"
  | "continue"
  | "approve"
  | "rework"
  | "manual-approve"
  | "delete";

export type DetailActionVariant = "primary" | "secondary" | "danger";

export interface DetailAction {
  readonly id: DetailActionId;
  readonly label: string;
  readonly variant: DetailActionVariant;
}

export interface DetailActionInput {
  readonly status: string;
  /** 五项自检是否全部通过；没有判定结果时为 false。 */
  readonly allPassed: boolean;
}

/**
 * 底部动作：只出现当前状态下真正有效的动作，不做灰态堆叠（PRD SHOULD）。
 *
 * - 草稿 →「开始执行」（主）：`POST /api/tasks/[id]/runs` 开跑，状态由执行派生（MKACG-1104）；
 * - 草稿 →「继续配置」：改参数与槽位（PATCH，`docs/prd/03-tasks.md` 接口表），保存后还能开始执行；
 * - 待校验且五项全通过 →「通过并完成」；
 * - 待校验且有未通过或未判定 →「按建议重做」（主）+「仍然通过」；
 * - 任何状态都有「删除」。
 *
 * 进行中与已完成不给状态写入动作：任务状态由执行派生，界面不写（PRD MUST 5）。
 * 原型里进行中那个「模拟完成」是演示用的状态写入按钮，与 MUST 5 冲突，这里不实现。
 */
export function detailActions({ status, allPassed }: DetailActionInput): DetailAction[] {
  const actions: DetailAction[] = [];

  if (status === "draft") {
    actions.push({ id: "start", label: "开始执行", variant: "primary" });
    actions.push({ id: "continue", label: "继续配置", variant: "secondary" });
  }

  if (status === "review") {
    if (allPassed) {
      actions.push({ id: "approve", label: "通过并完成", variant: "primary" });
    } else {
      actions.push({ id: "rework", label: "按建议重做", variant: "primary" });
      actions.push({ id: "manual-approve", label: "仍然通过", variant: "secondary" });
    }
  }

  actions.push({ id: "delete", label: "删除", variant: "danger" });
  return actions;
}

export type SeamTone = "positive" | "warning" | "danger";

export interface SeamNote {
  readonly text: string;
  readonly tone: SeamTone;
}

/**
 * 接缝落差条：文案直接取校验模块拼好的 `display`（`describeSeam`），不在这里再拼一遍，
 * 免得同一句话出现两种写法。没有接缝记录时写「未判定」而不是「通过」（AC-05-8）。
 */
export function seamNoteOf(seam: { display: string; passed: boolean } | null): SeamNote {
  if (!seam) {
    return { text: "原始输出接缝落差未判定", tone: "warning" };
  }
  return { text: seam.display, tone: seam.passed ? "positive" : "danger" };
}

export interface DeleteConfirm {
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
}

/** 删除的二次确认文案（PRD MUST 7 逐字）：标题带书名号里的任务名，说清成品图与文案一起没。 */
export function deleteConfirmOf(title: string): DeleteConfirm {
  return {
    title: "删除这个任务？",
    description: `「${title}」的成品图与配套文案会一并移除，不可恢复。`,
    confirmLabel: "删除",
  };
}

export interface CheckState {
  readonly label: string;
  readonly tone: "positive" | "warning" | "neutral";
}

/** 一项自检的显示：`null` 是「这次没有判定结果」，按「未判定」写，不写成通过（AC-05-8）。 */
export function checkStateOf(passed: boolean | null): CheckState {
  if (passed === true) return { label: "通过", tone: "positive" };
  if (passed === false) return { label: "待确认", tone: "warning" };
  return { label: "未判定", tone: "neutral" };
}

/**
 * 成品图的框比例：四方连续固定 1:1（PRD「成品图」段），其余按任务的 `ratio` 参数。
 *
 * 参数是自由文本（设置页的默认值能改），对不上 `n:m` 就退回 4:3，不让一个坏值把版面撑破。
 */
export function aspectRatioOf(purpose: string, ratio: string | null): string {
  if (purpose === "seamless") return "1 / 1";

  const [width, height] = (ratio ?? "").split(":");
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return "4 / 3";
  return `${w} / ${h}`;
}
