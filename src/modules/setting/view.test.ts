import { describe, expect, it } from "vitest";
import { findSetting } from "./registry";
import { toSettingView } from "./view";

/** 视图把「当前值 / 默认值 / 是否被改过」算好，界面不再自己比较（docs/prd/07-settings.md）。 */
describe("toSettingView", () => {
  const rule = findSetting("type");
  const ratio = findSetting("ratio");
  if (!rule || !ratio) throw new Error("测试依赖的键不存在");

  it("库里没有记录时给出默认值，且不算改过", () => {
    const view = toSettingView(rule, undefined);
    expect(view.value).toBe(true);
    expect(view.defaultValue).toBe(true);
    expect(view.changed).toBe(false);
    expect(view.updatedAt).toBeNull();
  });

  it("存的值与默认值相同时不算改过，不同时算改过", () => {
    const at = new Date("2026-12-28T00:00:00Z");
    expect(toSettingView(rule, { key: "type", value: true, updatedAt: at }).changed).toBe(false);

    const off = toSettingView(rule, { key: "type", value: false, updatedAt: at });
    expect(off.value).toBe(false);
    expect(off.changed).toBe(true);
    expect(off.updatedAt).toBe(at.toISOString());
  });

  it("文本项同样比较，例如把默认比例改成 1:1", () => {
    const changed = toSettingView(ratio, {
      key: "ratio",
      value: "1:1",
      updatedAt: new Date("2026-12-28T00:00:00Z"),
    });
    expect(changed.value).toBe("1:1");
    expect(changed.changed).toBe(true);
  });

  it("坏数据类型退回默认值，不让一条脏数据把整页带崩", () => {
    expect(toSettingView(rule, { key: "type", value: 42, updatedAt: new Date() }).value).toBe(true);
    expect(toSettingView(ratio, { key: "ratio", value: true, updatedAt: new Date() }).value).toBe(
      "4:3",
    );
  });
});
