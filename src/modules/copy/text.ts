/**
 * 四块文案的取文：复制单块与复制全部都从这里出（docs/prd/06 MUST 3「复制即原文」）。
 *
 * 这里只按固定顺序拼，不改写、不加引号、不去掉模型的措辞；顺序来自 `./constants`。
 * 风险提示一块内含三节（主图 / 详情图 / 锁定 SKU 规格图），每节一行、带上小标题，
 * 复制出去也知道说的是哪种图的风险。
 */
import { COPY_RISK_KEYS, COPY_RISK_SECTIONS, type CopyRiskKey } from "@/modules/gateway/copy";
import {
  COPY_BLOCK_KEYS,
  COPY_BLOCK_LABELS,
  COPY_BLOCK_RULES,
  COPY_BLOCK_SEPARATOR,
  COPY_RISK_SECTION_SEPARATOR,
  type CopyBlockKey,
} from "./constants";
import type { CopyDocRecord } from "./repo";

/** 风险提示里的一节：界面上是一行小标题加一段文字，复制时带上小标题。 */
export interface CopyBlockSection {
  key: CopyRiskKey;
  label: string;
  text: string;
}

/** 一块文案：界面上是一张卡片，复制按钮拿的就是 `text`。 */
export interface CopyBlock {
  key: CopyBlockKey;
  label: string;
  rule: string;
  text: string;
  /** 风险提示一块才有的三节；其余块没有小节。 */
  sections?: CopyBlockSection[];
}

/** 风险提示的三节，标题与顺序取自 `COPY_RISK_SECTIONS`。 */
export function copyRiskSections(doc: CopyDocRecord): CopyBlockSection[] {
  return COPY_RISK_KEYS.map((key) => ({
    key,
    label: COPY_RISK_SECTIONS[key].label,
    text: doc.riskNotes[key],
  }));
}

/** 风险提示这一块的原文：三节各一行，行首是小标题。 */
function copyRiskText(doc: CopyDocRecord): string {
  return copyRiskSections(doc)
    .map((section) => `${section.label}：${section.text}`)
    .join(COPY_RISK_SECTION_SEPARATOR);
}

/** 一块的原文：商品名是两个备选各一行，营销文案是日常版在上、活动版在下。 */
export function copyBlockText(doc: CopyDocRecord, key: CopyBlockKey): string {
  switch (key) {
    case "productNames":
      return doc.productNames.join("\n");
    case "materialName":
      return doc.materialName;
    case "marketing":
      return [doc.marketingDaily, doc.marketingPromo].join("\n");
    case "riskNote":
      return copyRiskText(doc);
  }
}

export function copyBlocks(doc: CopyDocRecord): CopyBlock[] {
  return COPY_BLOCK_KEYS.map((key) => ({
    key,
    label: COPY_BLOCK_LABELS[key],
    rule: COPY_BLOCK_RULES[key],
    text: copyBlockText(doc, key),
    ...(key === "riskNote" ? { sections: copyRiskSections(doc) } : {}),
  }));
}

/** 复制全部：四段之间空一行，顺序固定（docs/prd/06 MUST 3）。 */
export function copyAllText(doc: CopyDocRecord): string {
  return COPY_BLOCK_KEYS.map((key) => copyBlockText(doc, key)).join(COPY_BLOCK_SEPARATOR);
}
