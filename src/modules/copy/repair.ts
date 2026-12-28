/**
 * 按规则修正模型给的四块（docs/prd/06「不合规（长度、禁用字）时按规则修正或重生成」）。
 *
 * 先做「截短」：超字数的商品名截到四字 / 五字，超三字的材质名截到三字。
 * 需要补字的（商品名太短、活动版缺限时卖点）不在这里硬凑 —— 补字等于替模型编内容，
 * 交给 `./generate` 重生成一次。材质名命中禁用字同样先重生成，两次都命中的话
 * 才改用 `MATERIAL_NAME_ALTERNATIVES` 里的备选（`repairBannedMaterial`）。
 */
import {
  BANNED_MATERIAL_CHARS,
  MATERIAL_NAME_LENGTH,
  PRODUCT_NAME_LENGTHS,
  charLength,
  type CopyDraft,
} from "@/modules/gateway/copy";
import { MATERIAL_NAME_ALTERNATIVES } from "./constants";

export interface RepairResult {
  /** 修正后的四块：还可能不合规，交给调用方再校验一次。 */
  draft: CopyDraft;
  /** 每一处改动的说明，只进日志；文案本身是模型原文，界面上不改写。 */
  notes: string[];
}

/** 逐字截断（CJK 一个字算一个），不是按下标切 UTF-16 码元。 */
function truncate(value: string, length: number): string {
  return Array.from(value.trim()).slice(0, length).join("");
}

/**
 * 两个备选：已经是「一个四字、一个五字」就原样返回，否则按位置截到四字 / 五字。
 *
 * 先判这一句是为了与校验侧同一口径（`checkCopyDraft` 把两个名字排成升序再和
 * `PRODUCT_NAME_LENGTHS` 比对）：模型先给五字、后给四字本身已合规，
 * 照着位置截短反而会把它改成两个四字，白问一次上游。
 */
function repairProductNames(names: readonly string[], notes: string[]): string[] {
  const trimmed = names.map((name) => name.trim()).filter((name) => name.length > 0);
  if (trimmed.length !== 2) return trimmed;

  const lengths = trimmed.map(charLength).sort((a, b) => a - b);
  if (PRODUCT_NAME_LENGTHS.every((expected, index) => lengths[index] === expected)) {
    return trimmed;
  }

  return trimmed.map((name, index) => {
    const repaired = truncate(name, PRODUCT_NAME_LENGTHS[index]);
    if (repaired !== name) {
      notes.push(`商品名「${name}」超字数，已截到 ${charLength(repaired)} 字`);
    }
    return repaired;
  });
}

function repairMaterialName(material: string, notes: string[]): string {
  const trimmed = material.trim();
  if (charLength(trimmed) <= MATERIAL_NAME_LENGTH) return trimmed;

  const repaired = truncate(trimmed, MATERIAL_NAME_LENGTH);
  notes.push(`材质名「${trimmed}」超过三字，已截到「${repaired}」`);

  return repaired;
}

export function repairDraft(draft: CopyDraft): RepairResult {
  const notes: string[] = [];

  return {
    draft: {
      ...draft,
      productNames: repairProductNames(draft.productNames, notes),
      materialName: repairMaterialName(draft.materialName, notes),
    },
    notes,
  };
}

/**
 * 材质名仍命中禁用字时的备选（docs/prd/06 SHOULD）：
 * 换成一个不含禁用字的三字名并记一条说明；没命中就返回 `null`，不动原文。
 */
export function repairBannedMaterial(draft: CopyDraft): RepairResult | null {
  const material = draft.materialName.trim();
  const banned = (value: string) => BANNED_MATERIAL_CHARS.some((char) => value.includes(char));
  if (!banned(material)) return null;

  const alternative = MATERIAL_NAME_ALTERNATIVES.find(
    (name) => name !== material && !banned(name),
  );
  if (!alternative) return null;

  return {
    draft: { ...draft, materialName: alternative },
    notes: [`材质名「${material}」仍命中禁用字，改用备选「${alternative}」`],
  };
}
