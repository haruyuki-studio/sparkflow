import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import {
  assertSlotRefs,
  missingSlots,
  purposeRequirementMessage,
  requiredSlots,
  slotLabel,
} from "./slots";
import type { TaskAssetRole } from "./schema";

/**
 * 素材槽位规则（docs/prd/03-tasks.md MUST 2、3、AC-2）。
 *
 * 四种用途各要哪几格素材、缺格时说什么话都锁在这里；
 * 向导「下一步」的禁用与接口 400 的文案都由这些纯函数决定。
 */
describe("素材槽位规则", () => {
  it("AC-2 贴图合成要图案源图与场景底图，只配图案源图时缺场景底图", () => {
    expect(requiredSlots("compose")).toEqual(["motif", "scene"]);
    expect(missingSlots("compose", ["motif"])).toEqual(["scene"]);
    expect(missingSlots("compose", ["scene"])).toEqual(["motif"]);
    expect(missingSlots("compose", ["motif", "scene"])).toEqual([]);
  });

  it("AC-2 白底处理只要白底底图，四方连续与生成场景只要图案源图", () => {
    expect(requiredSlots("white")).toEqual(["white"]);
    expect(requiredSlots("seamless")).toEqual(["motif"]);
    expect(requiredSlots("scene")).toEqual(["motif"]);
    expect(missingSlots("white", ["white"])).toEqual([]);
    expect(missingSlots("seamless", [])).toEqual(["motif"]);
  });

  it("槽位名就是素材类型名", () => {
    expect(slotLabel("motif")).toBe("图案源图");
    expect(slotLabel("scene")).toBe("场景底图");
    expect(slotLabel("white")).toBe("白底底图");
  });

  it("AC-2 提示语点名这个用途需要的素材类型", () => {
    expect(purposeRequirementMessage("compose")).toBe("这个用途需要图案源图与场景底图");
    expect(purposeRequirementMessage("white")).toBe("这个用途需要白底底图");
    expect(purposeRequirementMessage("seamless")).toBe("这个用途需要图案源图");
  });

  it("AC-2 槽位配齐时通过校验", () => {
    expect(() =>
      assertSlotRefs("compose", [
        { role: "motif" },
        { role: "scene" },
      ]),
    ).not.toThrow();
  });

  it("AC-2 缺槽位时报 400，并点名缺的是哪几格", () => {
    expect(() => assertSlotRefs("compose", [{ role: "motif" }])).toThrowError(
      "这个用途需要图案源图与场景底图",
    );
    expect(() => assertSlotRefs("compose", [{ role: "motif" }])).toThrowError(AppError);
  });

  it("AC-2 多出用途用不上的槽位也按配不齐报错", () => {
    expect(() =>
      assertSlotRefs("white", [
        { role: "white" },
        { role: "motif" },
      ]),
    ).toThrowError("这个用途需要白底底图");
  });

  it("同一个槽位放两张素材时报错，不静默丢一张", () => {
    let error: unknown;
    try {
      assertSlotRefs("seamless", [{ role: "motif" }, { role: "motif" }]);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).message).toBe("一个槽位只能放一张素材：图案源图");
    expect((error as AppError).details).toMatchObject({ code: "TASK_ASSET_DUPLICATED" });
  });

  it("缺槽位的报错带上用途与所需槽位，便于接口排查", () => {
    let error: unknown;
    try {
      assertSlotRefs("compose", [{ role: "scene" }]);
    } catch (caught) {
      error = caught;
    }

    expect((error as AppError).details).toMatchObject({
      code: "TASK_ASSET_SLOTS",
      purpose: "compose",
      required: ["motif", "scene"] satisfies TaskAssetRole[],
    });
  });
});
