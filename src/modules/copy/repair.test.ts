import { describe, expect, it } from "vitest";
import { type CopyDraft, charLength } from "@/modules/gateway/copy";
import { repairBannedMaterial, repairDraft } from "./repair";

/**
 * 按规则修正模型给的四块（docs/prd/06 规则表、AC-06-1、AC-06-2）。
 *
 * 只截短、不补字：补字等于替模型编内容（MUST 2 不许内置模板冒充模型输出）。
 */
function draftOf(overrides: Partial<CopyDraft> = {}): CopyDraft {
  return {
    productNames: ["云纹桌布", "奶油云纹布"],
    materialName: "仿棉麻",
    marketingDaily: "云纹落在桌面上，安静又耐看。",
    marketingPromo: "限时活动开抢，先到先得。",
    riskNotes: {
      main: "同一张主图只放一个规格。",
      detail: "尺寸与颜色可能与实物存在合理误差。",
      sku: "锁定 SKU 规格图不随活动变化。",
    },
    ...overrides,
  };
}

describe("四块文案的规则修正", () => {
  it("已合规的四块原样返回，不留说明（AC-06-1）", () => {
    const { draft, notes } = repairDraft(draftOf());

    expect(draft).toEqual(draftOf());
    expect(notes).toEqual([]);
  });

  it("五字在前、四字在后的合规输出原样返回，不被截坏（AC-06-1）", () => {
    const given = ["奶油云纹布", "云纹桌布"];

    const { draft, notes } = repairDraft(draftOf({ productNames: given }));

    // 校验方比的是长度集合而不是位置，修正不能把 5 字 + 4 字改成 4 字 + 4 字。
    expect(draft.productNames).toEqual(given);
    expect(notes).toEqual([]);
  });

  it("商品名超字数时截短到一个四字、一个五字，并记一条说明（AC-06-1）", () => {
    const { draft, notes } = repairDraft(
      draftOf({ productNames: ["云纹桌布加长版", "奶油云纹布"] }),
    );

    expect(draft.productNames).toEqual(["云纹桌布", "奶油云纹布"]);
    expect(notes).toEqual(["商品名「云纹桌布加长版」超字数，已截到 4 字"]);
  });

  it("两个都超字数时，第一个落四字、第二个落五字，长度一个都不多（AC-06-1）", () => {
    const { draft } = repairDraft(draftOf({ productNames: ["奶油云纹布加", "云纹桌布桌面"] }));

    expect(draft.productNames.map((name) => charLength(name))).toEqual([4, 5]);
  });

  it("第一个已合规、第二个超字数时只截第二个，合规的那个不动（AC-06-1）", () => {
    const { draft, notes } = repairDraft(
      draftOf({ productNames: ["云纹桌布", "奶油云纹布加长"] }),
    );

    // 一半合规的混合输入：位置修法不能把本来就是四字的第一个也改掉。
    expect(draft.productNames).toEqual(["云纹桌布", "奶油云纹布"]);
    expect(notes).toEqual(["商品名「奶油云纹布加长」超字数，已截到 5 字"]);
  });

  it("材质名超过三字时截到三字，并记一条说明（AC-06-2）", () => {
    const { draft, notes } = repairDraft(draftOf({ materialName: "仿棉麻混纺" }));

    expect(draft.materialName).toBe("仿棉麻");
    expect(notes).toEqual(["材质名「仿棉麻混纺」超过三字，已截到「仿棉麻」"]);
  });

  it("材质名本身合规时不做替换（AC-06-2）", () => {
    expect(repairBannedMaterial(draftOf())).toBeNull();
  });

  it("材质名命中禁用字时改用不含禁用字的三字备选，并记一条说明（AC-06-2）", () => {
    const result = repairBannedMaterial(draftOf({ materialName: "真皮革" }));

    expect(result?.draft.materialName).toBe("复合布");
    expect(result?.notes).toEqual(["材质名「真皮革」仍命中禁用字，改用备选「复合布」"]);
    // 其余三块不动：换的只是材质名这一个词。
    expect(result?.draft.marketingDaily).toBe("云纹落在桌面上，安静又耐看。");
  });
});
