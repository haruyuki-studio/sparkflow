import { describe, expect, it } from "vitest";
import { COPY_RISK_KEYS, COPY_RISK_SECTIONS, COPY_RULE_CODES } from "@/modules/gateway/copy";
import { buildCopyMessages, copyDraftRules, copyRepairInstruction } from "./prompt";

/**
 * 生成文案的提示词（docs/prd/06 MUST 2、规则表）。
 *
 * 规则由代码写死并跟着常量走：用户改 Agent 提示词只改语气，改不掉字数与禁用字。
 */
const FACTS = {
  title: "云纹桌布",
  purposeLabel: "贴图合成",
  ratio: "4:3",
  material: "TPU",
  outputSize: "8K",
  sceneStyle: "",
  assetNames: ["云纹", "木桌面"],
};

describe("文案提示词", () => {
  it("规则里的字数与禁用字摘自文案通道的同一份常量（AC-06-1、AC-06-2）", () => {
    const rules = copyDraftRules().join("\n");

    expect(rules).toContain("一个 4 字、一个 5 字");
    expect(rules).toContain("材质名 3 个字");
    expect(rules).toContain("皮");
    expect(rules).toContain("革");
    expect(rules).toContain("膜");
    expect(rules).toContain("硅");
  });

  it("活动版必须带限时卖点，规则里点名可选措辞（AC-06-3）", () => {
    expect(copyDraftRules().join("\n")).toContain("限时");
    expect(copyDraftRules().join("\n")).toContain("先到先得");
  });

  it("风险提示按主图、详情图、锁定 SKU 规格图三节各给一句规则（AC-F07-2）", () => {
    const rules = copyDraftRules().join("\n");

    expect(rules).toContain("riskNotes：一个对象");
    for (const key of COPY_RISK_KEYS) {
      expect(rules).toContain(`riskNotes.${key}：${COPY_RISK_SECTIONS[key].label}，`);
      expect(rules).toContain(COPY_RISK_SECTIONS[key].guidance);
    }
  });

  it("系统提示是 Agent 绑定的提示词加规则，用户输入是任务事实（MUST 2）", () => {
    const messages = buildCopyMessages(FACTS, "你在拾光工作台里负责写文案。");

    expect(messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(messages[0].content.startsWith("你在拾光工作台里负责写文案。")).toBe(true);
    expect(messages[0].content).toContain("只输出一个 JSON 对象");
    expect(messages[1].content).toContain("任务：云纹桌布");
    expect(messages[1].content).toContain("用途：贴图合成");
    expect(messages[1].content).toContain("比例 4:3");
    expect(messages[1].content).toContain("素材：云纹、木桌面");
  });

  it("任务没填的参数不进提示词，不写空标签（MUST 6 的可读性）", () => {
    const messages = buildCopyMessages({ ...FACTS, sceneStyle: "", assetNames: [] }, "写文案");

    expect(messages[1].content).not.toContain("风格");
    expect(messages[1].content).not.toContain("素材：");
  });

  it("重生成时把没过的规则逐条说清楚（AC-06-7）", () => {
    const instruction = copyRepairInstruction([
      { code: COPY_RULE_CODES.promoUrgency, detail: "活动版要带限时卖点" },
    ]);

    expect(instruction).toContain("上一版没有通过规则检查");
    expect(instruction).toContain("活动版要带限时卖点");
    expect(instruction).toContain("仍然只输出那个 JSON 对象");
  });
});
