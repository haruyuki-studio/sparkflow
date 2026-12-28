import { describe, expect, it } from "vitest";
import { SETTINGS, SETTING_KEYS, findSetting } from "./registry";

/**
 * 设置项登记表与 PRD 表格的对应关系（docs/prd/07-settings.md「通用规则 / 功能开关 / 默认参数」）。
 *
 * 这条断言故意把键与默认值写死一遍：PRD MUST 5 要求「键与默认值必须与本节表格逐字一致」，
 * 只比对条数或分组抓不到改名与改默认值这类漂移。
 */
describe("SETTINGS 与 PRD 07 的表格逐字一致", () => {
  it("13 项，按 PRD 的表格顺序排列", () => {
    expect(SETTING_KEYS).toEqual([
      "type",
      "compose",
      "seamless",
      "white",
      "size",
      "deliver",
      "review",
      "promoNotice",
      "autoCopy",
      "reviewMode",
      "ratio",
      "material",
      "outputSize",
    ]);
  });

  it("通用规则 7 个开关，默认全开", () => {
    const rules = SETTINGS.filter((entry) => entry.group === "rule");
    expect(rules).toHaveLength(7);
    for (const rule of rules) {
      expect(rule.kind, `${rule.key} 应为开关`).toBe("boolean");
      expect(rule.defaultValue, `${rule.key} 默认应为开`).toBe(true);
    }
  });

  it("功能开关 3 个，名称与表格一致", () => {
    const features = SETTINGS.filter((entry) => entry.group === "feature");
    expect(features.map((entry) => [entry.key, entry.label])).toEqual([
      ["promoNotice", "大促提醒条"],
      ["autoCopy", "完成后自动生成文案"],
      ["reviewMode", "默认开启评审模式"],
    ]);
  });

  it("默认参数 3 个文本项，取值为 4:3 / TPU / 8K", () => {
    const params = SETTINGS.filter((entry) => entry.group === "param");
    expect(params.map((entry) => [entry.key, entry.kind, entry.defaultValue])).toEqual([
      ["ratio", "text", "4:3"],
      ["material", "text", "TPU"],
      ["outputSize", "text", "8K"],
    ]);
  });

  it("键不重复，未知键查不到", () => {
    expect(new Set(SETTING_KEYS).size).toBe(SETTING_KEYS.length);
    expect(findSetting("ratio")?.label).toBe("默认比例");
    expect(findSetting("theme")).toBeUndefined();
  });
});
