/**
 * 生成文案的提示词：Agent 绑定里那段提示词当系统提示，任务事实与四块规则当用户输入。
 *
 * 四块规则由代码固定（docs/prd/06），用户改提示词只改语气与角度，规则这条改不掉；
 * 规则里的字数与禁用字取自文案通道的同一份常量，不在两处各写一遍。
 * 风险提示三节（主图 / 详情图 / 锁定 SKU 规格图）的标题与写法同样从常量展开。
 */
import {
  BANNED_MATERIAL_CHARS,
  COPY_RISK_KEYS,
  COPY_RISK_SECTIONS,
  MATERIAL_NAME_LENGTH,
  PRODUCT_NAME_LENGTHS,
  PROMO_URGENCY_WORDS,
  type ChatMessage,
  type CopyDraftIssue,
} from "@/modules/gateway/copy";

/** 任务上能交给模型的事实；没有的参数留空字符串，提示词里就不出现那一项。 */
export interface CopyTaskFacts {
  title: string;
  purposeLabel: string;
  ratio: string;
  material: string;
  outputSize: string;
  sceneStyle: string;
  assetNames: string[];
}

/** 四块的硬规则：与 `checkCopyDraft` 一一对应，模型照这条写就能一次过。 */
export function copyDraftRules(): string[] {
  return [
    "只输出一个 JSON 对象，不要在 JSON 前后写解释。",
    `productNames：两个商品名备选，一个 ${PRODUCT_NAME_LENGTHS[0]} 字、一个 ${PRODUCT_NAME_LENGTHS[1]} 字。`,
    `materialName：材质名 ${MATERIAL_NAME_LENGTH} 个字，不出现「${BANNED_MATERIAL_CHARS.join("」「")}」。`,
    "marketingDaily：日常版营销文案；marketingPromo：活动版营销文案。",
    `活动版必须带上限时卖点（${PROMO_URGENCY_WORDS.join(" / ")} 任一处）。`,
    `riskNotes：一个对象，三个键 ${COPY_RISK_KEYS.join(" / ")}，各写一句，都要落到自家成品上。`,
    ...COPY_RISK_KEYS.map((key) => {
      const section = COPY_RISK_SECTIONS[key];
      return `riskNotes.${key}：${section.label}，${section.guidance}。`;
    }),
  ];
}

function factsLines(facts: CopyTaskFacts): string[] {
  const params: string[] = [];
  if (facts.ratio) params.push(`比例 ${facts.ratio}`);
  if (facts.material) params.push(`材质质感 ${facts.material}`);
  if (facts.outputSize) params.push(`输出尺寸 ${facts.outputSize}`);
  if (facts.sceneStyle) params.push(`场景风格 ${facts.sceneStyle}`);

  const lines = [`任务：${facts.title}`, `用途：${facts.purposeLabel}`];
  if (params.length > 0) lines.push(`参数：${params.join(" · ")}`);
  if (facts.assetNames.length > 0) lines.push(`素材：${facts.assetNames.join("、")}`);

  return lines;
}

export function buildCopyMessages(facts: CopyTaskFacts, agentPrompt: string): ChatMessage[] {
  const system = [agentPrompt.trim(), ...copyDraftRules()].filter((line) => line.length > 0);

  return [
    { role: "system", content: system.join("\n") },
    {
      role: "user",
      content: [...factsLines(facts), "请按规则输出四块文案的 JSON。"].join("\n"),
    },
  ];
}

/** 第二轮：把上一版没过的规则说清楚，让它只重写这四块。 */
export function copyRepairInstruction(issues: readonly CopyDraftIssue[]): string {
  return [
    "上一版没有通过规则检查，请按下面的问题重写四块文案：",
    ...issues.map((issue) => `- ${issue.detail}`),
    "仍然只输出那个 JSON 对象。",
  ].join("\n");
}
