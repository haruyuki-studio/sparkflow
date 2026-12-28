// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SettingView } from "@/modules/setting/view";

import { SettingSection } from "./SettingSection";

/**
 * 设置项的三组控件（MKACG-1078 AC-3、docs/prd/07-settings.md AC-07-8）。
 *
 * - 布尔项是 `role="switch"` + `aria-checked`，点一下立刻提交；
 * - 默认参数（比例 / 材质 / 尺寸）是下拉，选完立刻提交，没有「保存」按钮；
 * - 库里存着枚举外的旧值时，下拉原样显示该值，不静默改成默认值。
 */
const mocks = vi.hoisted(() => ({ fetchJson: vi.fn() }));

vi.mock("@/components/api", () => ({ fetchJson: mocks.fetchJson }));

function view(partial: Partial<SettingView> & Pick<SettingView, "key" | "label" | "group">): SettingView {
  return {
    description: `${partial.label}的说明`,
    kind: partial.group === "param" ? "text" : "boolean",
    value: partial.group === "param" ? "4:3" : true,
    defaultValue: partial.group === "param" ? "4:3" : true,
    changed: false,
    updatedAt: null,
    ...partial,
  };
}

const SETTINGS: SettingView[] = [
  view({ key: "type", label: "素材类型区分", group: "rule" }),
  view({ key: "autoCopy", label: "自动生成文案", group: "feature", value: false }),
  view({ key: "ratio", label: "默认比例", group: "param", value: "4:3" }),
  view({ key: "material", label: "默认材质", group: "param", value: "TPU" }),
  view({ key: "outputSize", label: "默认尺寸", group: "param", value: "8K" }),
];

beforeEach(() => {
  mocks.fetchJson.mockReset();
});

afterEach(() => {
  cleanup();
});

function renderSection(settings: SettingView[] = SETTINGS) {
  render(<SettingSection initialSettings={settings} />);
}

function selectOf(label: string): HTMLSelectElement {
  return screen.getByLabelText(label) as HTMLSelectElement;
}

describe("SettingSection 默认参数", () => {
  it("三项都是下拉，选项来自任务参数枚举", () => {
    renderSection();

    expect(selectOf("默认比例").tagName).toBe("SELECT");
    expect([...selectOf("默认比例").options].map((option) => option.value)).toEqual([
      "4:3",
      "3:4",
      "1:1",
    ]);
    expect([...selectOf("默认材质").options].map((option) => option.value)).toEqual([
      "TPU",
      "复合布",
      "仿布",
      "棉麻",
    ]);
    expect([...selectOf("默认尺寸").options].map((option) => option.value)).toEqual([
      "8K",
      "4K",
      "2K",
    ]);
  });

  it("选完立刻提交这一项，页面上没有单独的保存按钮", async () => {
    mocks.fetchJson.mockResolvedValue({
      settings: SETTINGS.map((item) => (item.key === "ratio" ? { ...item, value: "3:4" } : item)),
    });
    renderSection();

    await act(async () => {
      const select = selectOf("默认比例");
      select.value = "3:4";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(mocks.fetchJson).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.fetchJson.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ ratio: "3:4" });
    expect(screen.queryByTestId("setting-save-ratio")).toBeNull();
  });

  it("库里存着枚举外的旧值时，下拉原样显示它而不是变成默认值", () => {
    renderSection(
      SETTINGS.map((item) => (item.key === "ratio" ? { ...item, value: "16:9 老值" } : item)),
    );

    const select = selectOf("默认比例");
    expect(select.value).toBe("16:9 老值");
    expect([...select.options].map((option) => option.value)).toContain("16:9 老值");
  });
});

describe("SettingSection 开关", () => {
  it("布尔项是 role=switch，aria-checked 跟着当前值走", () => {
    renderSection();

    const rule = screen.getByRole("switch", { name: "素材类型区分" });
    const feature = screen.getByRole("switch", { name: "自动生成文案" });
    expect(rule.getAttribute("aria-checked")).toBe("true");
    expect(feature.getAttribute("aria-checked")).toBe("false");
  });

  it("点开关立刻提交取反后的值", async () => {
    mocks.fetchJson.mockResolvedValue({ settings: SETTINGS });
    renderSection();

    await act(async () => screen.getByRole("switch", { name: "素材类型区分" }).click());

    const [, init] = mocks.fetchJson.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ type: false });
  });
});
