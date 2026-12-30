/**
 * 配套文案的登记表：四块的名字与规则（docs/prd/06-copy.md、docs/design/workbench.md §8.5）。
 *
 * 四块的顺序就是「复制全部」的排列顺序，页面、组件与测试读同一份；
 * 规则文字从 `@/modules/gateway/copy` 的同一份常量派生（AGENTS.md 规则 1：新增一个选项只改一处），
 * 校验、修正、提示词三处不会各写一遍字数与禁用字。
 */
import {
  BANNED_MATERIAL_CHARS,
  COPY_RISK_KEYS,
  COPY_RISK_SECTIONS,
  MATERIAL_NAME_LENGTH,
  PRODUCT_NAME_LENGTHS,
  PROMO_URGENCY_WORDS,
} from "@/modules/gateway/copy";

export const COPY_BLOCK_KEYS = ["productNames", "materialName", "marketing", "riskNote"] as const;

export type CopyBlockKey = (typeof COPY_BLOCK_KEYS)[number];

export const COPY_BLOCK_LABELS: Record<CopyBlockKey, string> = {
  productNames: "商品名",
  materialName: "材质名",
  marketing: "营销文案",
  riskNote: "风险提示",
};

const BANNED_CHARS_TEXT = BANNED_MATERIAL_CHARS.map((char) => `「${char}」`).join("");
const URGENCY_TEXT = PROMO_URGENCY_WORDS.join(" / ");
/** 风险提示三节的标题，按主图 / 详情图 / 锁定 SKU 规格图的顺序。 */
const RISK_SECTIONS_TEXT = COPY_RISK_KEYS.map((key) => COPY_RISK_SECTIONS[key].label).join(" / ");

/** 每块写什么样（docs/design/workbench.md §8.5 的「规则」一列）。 */
export const COPY_BLOCK_RULES: Record<CopyBlockKey, string> = {
  productNames: `两个备选，一个 ${PRODUCT_NAME_LENGTHS[0]} 字、一个 ${PRODUCT_NAME_LENGTHS[1]} 字`,
  materialName: `${MATERIAL_NAME_LENGTH} 个字，不含 ${BANNED_CHARS_TEXT}`,
  marketing: `日常版 + 活动版，活动版带限时卖点（${URGENCY_TEXT} 任一处）`,
  riskNote: `三节各一句：${RISK_SECTIONS_TEXT}`,
};

/** 「复制全部」时四块之间空一行（docs/prd/06 MUST 3）。 */
export const COPY_BLOCK_SEPARATOR = "\n\n";

/** 风险提示三节之间一行一个（同属一块，不再空行，读起来是一条风险说明）。 */
export const COPY_RISK_SECTION_SEPARATOR = "\n";

/**
 * 材质名的备选（docs/prd/06 SHOULD：仍命中禁用字时改用不含禁用字的备选并记一条说明）。
 *
 * 只在模型两次都写出禁用字时才动用：这三个名字是三个字且不含「皮 / 革 / 膜 / 硅」，
 * 换成其中一个不改变四块文案的其余内容。
 */
export const MATERIAL_NAME_ALTERNATIVES = ["复合布", "棉麻布", "帆布面"] as const;

/**
 * 生成任务的状态（`copy_job.status` 的取值）。
 *
 * 没有 `done`：生成成功后这一行直接删掉，文案落在 `copy_doc` 里，界面靠「有没有文案」判断完成。
 */
export const COPY_JOB_STATUSES = ["pending", "running", "failed"] as const;

export type CopyJobStatus = (typeof COPY_JOB_STATUSES)[number];

export const COPY_JOB_ERROR_CODES = {
  /** 生成过程中失败（网关未配置、上游报错、两次都不合规）。 */
  failed: "COPY_GENERATE_FAILED",
  /** 进程重启时残留的 running。 */
  interrupted: "COPY_JOB_INTERRUPTED",
} as const;

/** worker 的轮询间隔：文案生成是用户点了才跑的一条，不必比执行链路更勤。 */
export const COPY_JOB_POLL_INTERVAL_MS = 1000;
