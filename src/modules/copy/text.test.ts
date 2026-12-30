import { describe, expect, it } from "vitest";
import { COPY_RISK_KEYS, COPY_RISK_SECTIONS } from "@/modules/gateway/copy";
import type { CopyDocRecord } from "./repo";
import { copyAllText, copyBlockText, copyBlocks } from "./text";

/**
 * 四块文案的取文（docs/prd/06 MUST 3、AC-06-4、AC-F07-5）。
 *
 * 复制出去的东西必须与页面显示逐字一致：这里锁顺序、锁分隔符、锁原文不改写。
 * 风险提示一块内含三节（主图 / 详情图 / 锁定 SKU 规格图），三节之间不空行，
 * 所以「复制全部」按空行切仍然是四段。
 */
const DOC: CopyDocRecord = {
  taskId: "task-1",
  productNames: ["云纹桌布", "奶油云纹布"],
  materialName: "仿棉麻",
  marketingDaily: "云纹落在桌面上，安静又耐看。",
  marketingPromo: "限时活动开抢，先到先得。",
  riskNotes: {
    main: "同一张主图只放一个规格，SKU 不混淆。",
    detail: "尺寸、颜色与材质可能与实物存在合理误差，介意慎拍。",
    sku: "锁定 SKU 规格图一经锁定，不随活动变化。",
  },
};

/** 风险提示这一块应有的三行原文：每行「标题：正文」，行间一个换行。 */
const RISK_LINES = COPY_RISK_KEYS.map(
  (key) => `${COPY_RISK_SECTIONS[key].label}：${DOC.riskNotes[key]}`,
);

describe("四块文案取文", () => {
  it("商品名一块给两个备选，各占一行（AC-06-1）", () => {
    expect(copyBlockText(DOC, "productNames")).toBe("云纹桌布\n奶油云纹布");
  });

  it("营销文案一块给日常版与活动版两个版本（AC-06-3）", () => {
    expect(copyBlockText(DOC, "marketing")).toBe(
      "云纹落在桌面上，安静又耐看。\n限时活动开抢，先到先得。",
    );
  });

  it("风险提示一块把三节写成三行，行首是主图 / 详情图 / 锁定 SKU 规格图的小标题（AC-F07-5）", () => {
    expect(copyBlockText(DOC, "riskNote")).toBe(RISK_LINES.join("\n"));
  });

  it("复制全部按商品名、材质名、营销文案、风险提示四段排列，段间一个空行（AC-06-4）", () => {
    expect(copyAllText(DOC)).toBe(
      [
        "云纹桌布\n奶油云纹布",
        "仿棉麻",
        "云纹落在桌面上，安静又耐看。\n限时活动开抢，先到先得。",
        RISK_LINES.join("\n"),
      ].join("\n\n"),
    );
    // 风险三节之间不空行，所以按空行切仍是四段。
    expect(copyAllText(DOC).split("\n\n")).toHaveLength(4);
  });

  it("四张卡片带各自的规则说明，顺序与复制全部一致（AC-06-4）", () => {
    const blocks = copyBlocks(DOC);

    expect(blocks.map((block) => block.key)).toEqual([
      "productNames",
      "materialName",
      "marketing",
      "riskNote",
    ]);
    expect(blocks.map((block) => block.label)).toEqual([
      "商品名",
      "材质名",
      "营销文案",
      "风险提示",
    ]);
    // 卡片上显示的文字就是复制出去的文字，不做任何加工。
    expect(blocks.map((block) => block.text).join("\n\n")).toBe(copyAllText(DOC));
  });

  it("只有风险提示一块带三节，其余块没有小节（AC-F07-5）", () => {
    const blocks = copyBlocks(DOC);
    const risk = blocks.find((block) => block.key === "riskNote");

    expect(blocks.filter((block) => block.sections).map((block) => block.key)).toEqual(["riskNote"]);
    expect(risk?.sections?.map((section) => section.key)).toEqual([...COPY_RISK_KEYS]);
    expect(risk?.sections?.map((section) => section.label)).toEqual(
      COPY_RISK_KEYS.map((key) => COPY_RISK_SECTIONS[key].label),
    );
    expect(risk?.sections?.map((section) => section.text)).toEqual(
      COPY_RISK_KEYS.map((key) => DOC.riskNotes[key]),
    );
    // 小节拼起来就是这一块的原文。
    expect(risk?.sections?.map((section) => `${section.label}：${section.text}`).join("\n")).toBe(
      risk?.text,
    );
  });
});
