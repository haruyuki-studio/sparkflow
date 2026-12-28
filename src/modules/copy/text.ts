/**
 * 四块文案的取文：复制单块与复制全部都从这里出（docs/prd/06 MUST 3「复制即原文」）。
 *
 * 这里只按固定顺序拼，不改写、不加引号、不去掉模型的措辞；顺序来自 `./constants`。
 */
import {
  COPY_BLOCK_KEYS,
  COPY_BLOCK_LABELS,
  COPY_BLOCK_RULES,
  COPY_BLOCK_SEPARATOR,
  type CopyBlockKey,
} from "./constants";
import type { CopyDocRecord } from "./repo";

/** 一块文案：界面上是一张卡片，复制按钮拿的就是 `text`。 */
export interface CopyBlock {
  key: CopyBlockKey;
  label: string;
  rule: string;
  text: string;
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
      return doc.riskNote;
  }
}

export function copyBlocks(doc: CopyDocRecord): CopyBlock[] {
  return COPY_BLOCK_KEYS.map((key) => ({
    key,
    label: COPY_BLOCK_LABELS[key],
    rule: COPY_BLOCK_RULES[key],
    text: copyBlockText(doc, key),
  }));
}

/** 复制全部：四段之间空一行，顺序固定（docs/prd/06 MUST 3）。 */
export function copyAllText(doc: CopyDocRecord): string {
  return COPY_BLOCK_KEYS.map((key) => copyBlockText(doc, key)).join(COPY_BLOCK_SEPARATOR);
}
