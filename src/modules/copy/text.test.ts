import { describe, expect, it } from "vitest";
import type { CopyDocRecord } from "./repo";
import { copyAllText, copyBlockText, copyBlocks } from "./text";

/**
 * 四块文案的取文（docs/prd/06 MUST 3、AC-06-4）。
 *
 * 复制出去的东西必须与页面显示逐字一致：这里锁顺序、锁分隔符、锁原文不改写。
 */
const DOC: CopyDocRecord = {
  taskId: "task-1",
  productNames: ["云纹桌布", "奶油云纹布"],
  materialName: "仿棉麻",
  marketingDaily: "云纹落在桌面上，安静又耐看。",
  marketingPromo: "限时活动开抢，先到先得。",
  riskNote: "大促期间主图与详情图可替换，SKU 锁定时段规格图不可替换。",
};

describe("四块文案取文", () => {
  it("商品名一块给两个备选，各占一行（AC-06-1）", () => {
    expect(copyBlockText(DOC, "productNames")).toBe("云纹桌布\n奶油云纹布");
  });

  it("营销文案一块给日常版与活动版两个版本（AC-06-3）", () => {
    expect(copyBlockText(DOC, "marketing")).toBe(
      "云纹落在桌面上，安静又耐看。\n限时活动开抢，先到先得。",
    );
  });

  it("复制全部按商品名、材质名、营销文案、风险提示四段排列，段间一个空行（AC-06-4）", () => {
    expect(copyAllText(DOC)).toBe(
      [
        "云纹桌布\n奶油云纹布",
        "仿棉麻",
        "云纹落在桌面上，安静又耐看。\n限时活动开抢，先到先得。",
        "大促期间主图与详情图可替换，SKU 锁定时段规格图不可替换。",
      ].join("\n\n"),
    );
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
});
