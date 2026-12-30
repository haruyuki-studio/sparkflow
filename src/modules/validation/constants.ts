/**
 * 校验与评审模块的常量登记表（docs/prd/05-validation.md「五项自检」「接缝落差」「评审」）。
 *
 * 五件东西登记在这里：接缝落差的判据、四项用途各自的五项清单、评审的严重度与建议方向、
 * 评审行的产出方，以及「已按建议重做」的文案。界面按 `key` 读项名，不自己拼中文。
 */
import type { TaskPurpose } from "@/modules/task/schema";

/** 接缝落差阈值：≥ 1.3 判为未通过（PRD「接缝落差」节）。 */
export const SEAM_RATIO_THRESHOLD = 1.3;

/** 分母下限：图内相邻列的平均色差低于 4 就按 4 算，避免纯色图把比值放大成无穷。 */
export const SEAM_DIFF_FLOOR = 4;

export interface CheckItemDefinition {
  /** 落 `check_result.key` 的稳定标识，改文案不改它。 */
  readonly key: string;
  /** 项名，与 `docs/prd/05-validation.md` 的四组表格逐字一致（AC-05-1）。 */
  readonly name: string;
  /** 「什么样算通过」的一句说明，落 `check_result.label`（PRD MUST 3）。 */
  readonly label: string;
  /** 判定直接引用本次执行算出来的接缝落差，不让视觉判定重复给结论（PRD「五项自检」段）。 */
  readonly fromSeam?: boolean;
}

/**
 * 四项用途各自的五项自检（AC-05-1：项名与顺序逐字一致，每项都有一句说明）。
 *
 * 顺序就是界面展示的顺序（PRD SHOULD：按用途顺序展示）。
 */
export const CHECK_ITEMS: Record<TaskPurpose, readonly CheckItemDefinition[]> = {
  compose: [
    {
      key: "perspective",
      name: "透视贴合",
      label: "图案随物体的灭点收放，桌旗、抱枕这类立面不出现反向透视。",
    },
    {
      key: "lighting",
      name: "光影统一",
      label: "受光面与阴影落在同一个方向的同一侧，图案亮部不与环境光冲突。",
    },
    {
      key: "drape",
      name: "布料垂坠",
      label: "褶皱处的图案跟着布料弯折，不硬贴成一块平板。",
    },
    {
      key: "edge",
      name: "边缘干净",
      label: "物体外轮廓没有溢色、锯齿与残留的拼接痕。",
    },
    {
      key: "pattern-scale",
      name: "图案比例",
      label: "图案单元与物体的尺寸成合理比例，不糊成一片也不稀疏到看不出花纹。",
    },
  ],
  white: [
    {
      key: "print",
      name: "印花清除",
      label: "原有印花、logo 与文字都去掉，去印花的区域没有留下色块与鬼影。",
    },
    {
      key: "clutter",
      name: "杂物水印",
      label: "水印、价签、别针、灰尘这类非本体元素都被清掉。",
    },
    {
      key: "texture",
      name: "织物肌理保留",
      label: "纱线纹理、织法与褶皱还在，没有被磨平成塑料感。",
    },
    {
      key: "border",
      name: "包边完整",
      label: "领口、袖口、缝线的包边结构与针脚连续，不断线、不糊边。",
    },
    {
      key: "whiteness",
      name: "白底纯净",
      label: "背景是均匀的纯白，没有灰块、脏点与渐变投影。",
    },
  ],
  seamless: [
    {
      key: "seam-continuity",
      name: "接缝连续",
      label: "首尾两列的花纹跨边界续接，左右对接后看不出接缝。",
      fromSeam: true,
    },
    {
      key: "texture-even",
      name: "肌理均匀",
      label: "整幅的肌理密度一致，不出现一块密一块疏。",
    },
    {
      key: "no-fragment",
      name: "无突兀碎块",
      label: "没有孤立的色块、断枝与半截花头这类突兀碎块。",
    },
    {
      key: "pattern-scale",
      name: "图案比例",
      label: "图案单元的尺寸适合平铺，单元之间不互相挤压。",
    },
    {
      key: "tile-ready",
      name: "四方连续达标",
      label: "上下左右四个方向对接都能续接，接缝落差在阈值以内。",
      fromSeam: true,
    },
  ],
  scene: [
    {
      key: "perspective",
      name: "透视贴合",
      label: "主体与场景的灭点、地平线一致，近大远小成立。",
    },
    {
      key: "lighting",
      name: "光影统一",
      label: "主体受光方向与场景主光同向，投影颜色与地面材质相容。",
    },
    {
      key: "drape",
      name: "垂坠自然",
      label: "织物、窗帘这类软体的下垂与堆叠符合重力，没有硬挺的折角。",
    },
    {
      key: "edge",
      name: "边缘干净",
      label: "主体与背景的交界没有溢色、毛边与半透明的糊边。",
    },
    {
      key: "style",
      name: "风格统一",
      label: "主体与场景的质感、色温、写实程度是同一套风格。",
    },
  ],
};

/** 自检项的固定条数：四项用途都是五项（AC-05-8）。 */
export const CHECK_ITEM_COUNT = 5;

/** 评审行的产出方：`auto` 自动评审，`manual` 人工结论（含「仍然通过」与按建议重做）。 */
export const REVIEW_MODES = ["auto", "manual"] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];

/** 严重度只有三档（PRD MUST 5、AC-05-7）。 */
export const REVIEW_SEVERITIES = ["high", "suggest", "pass"] as const;
export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number];

export const REVIEW_SEVERITY_LABELS: Record<ReviewSeverity, string> = {
  high: "高",
  suggest: "建议",
  pass: "通过",
};

/** 建议方向四选，存中文原词：自定义文字与四选落在同一列（AC-05-7）。 */
export const REVIEW_DIRECTIONS = ["明暗", "图案大小", "肌理轻重", "底色冷暖"] as const;

/** 评审模式开关的设置项键（`src/modules/setting/registry.ts`）。 */
export const REVIEW_MODE_SETTING_KEY = "reviewMode";

/** 重做后自检全通过时的说明文案，与 PRD、设计规范逐字一致。 */
export const REWORK_PASSED_MESSAGE = "已按建议重做，自检全部通过";

/** 「仍然通过」写进 `review.body` 的开头，后面跟上当时的未通过项快照（PRD MUST 2）。 */
export const MANUAL_APPROVE_PREFIX = "用户仍然通过";

/** 按建议重做写进旧执行 `review.body` 的开头，后面跟上用户选的方向与补充说明。 */
export const REWORK_REQUEST_PREFIX = "按建议重做";

/** 一次执行的五项自检都不带原因时的兜底说明，保证未通过项也有可读原因（PRD MUST 3）。 */
export const CHECK_REASON_FALLBACK = "自检判定没有给出具体原因，需要看图复查";

/**
 * 五项自检判定没做成时写进 `run.judge_error` 的错误码，以及界面显示时的开头
 * （MKACG-1103：判定失败必须看得见，界面显示成「自检判定失败：<原因>」）。
 */
export const JUDGE_FAILURE_CODE = "JUDGE_FAILED";
export const JUDGE_FAILURE_PREFIX = "自检判定失败";

/**
 * 自检的判定要求（PRD「五项自检」段：统一在 `emit` 落盘之后对成品图判定）。
 *
 * 自检不是第四个 Agent 角色，所以这段要求写在模块里，不走 `agent_binding` 的提示词。
 */
export const SELF_CHECK_INSTRUCTION = [
  "你是拾光工作台的成品图质检员，只看这一张成品图，逐项判断。",
  "每项按给出的「什么样算通过」判 true 或 false，不要替用户改结论。",
  "未通过的项必须写清画面上的具体问题（哪一侧、哪一块、偏亮还是偏暗），不要写「不合格」。",
].join("\n");

/** 评审要求（接在视觉评审 Agent 的提示词后面，用来拿到可解析的意见）。 */
export const REVIEW_INSTRUCTION = [
  "只回一个 JSON 对象，不要解释：",
  '{"reviews":[{"severity":"high|suggest|pass","direction":"明暗|图案大小|肌理轻重|底色冷暖|","body":"意见说明"}]}',
  "severity 只能取这三个值；「通过」这条不给 direction，给空字符串。",
].join("\n");
