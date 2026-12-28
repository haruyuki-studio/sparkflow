// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AppearanceSection } from "./AppearanceSection";
import { THEME_STORAGE_KEY } from "./theme";

/**
 * 设置页外观块（MKACG-1078 AC-1、AC-07-7）。
 *
 * 三个选项按原型顺序排，`aria-pressed` 标当前选中；点一下立刻换 `<html data-theme>`
 * 并记进浏览器，切回朱砂是把属性移除而不是写 `data-theme="cinnabar"`。
 */
beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

afterEach(() => {
  cleanup();
});

describe("AppearanceSection", () => {
  it("三套主题按朱砂、松墨、靛青排，每个都有名称与说明", () => {
    render(<AppearanceSection />);

    const options = screen.getAllByRole("button");
    expect(options.map((option) => option.getAttribute("data-testid"))).toEqual([
      "theme-option-cinnabar",
      "theme-option-pine",
      "theme-option-indigo",
    ]);
    expect(options[0].textContent).toContain("朱砂");
    expect(options[0].textContent).toContain("纸白 + 朱砂红");
    expect(options[1].textContent).toContain("松墨");
    expect(options[1].textContent).toContain("纸白 + 松墨绿");
    expect(options[2].textContent).toContain("靛青");
    expect(options[2].textContent).toContain("纸白 + 靛青蓝");
  });

  it("没存过主题时朱砂是当前项，html 上没有 data-theme", () => {
    render(<AppearanceSection />);

    expect(screen.getByTestId("theme-option-cinnabar").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("theme-option-pine").getAttribute("aria-pressed")).toBe("false");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("点松墨立刻换主题并记住，选中态跟着走", () => {
    render(<AppearanceSection />);

    act(() => screen.getByTestId("theme-option-pine").click());

    expect(document.documentElement.getAttribute("data-theme")).toBe("pine");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("pine");
    expect(screen.getByTestId("theme-option-pine").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("theme-option-cinnabar").getAttribute("aria-pressed")).toBe("false");
  });

  it("再点回朱砂是移除属性，不是写 data-theme=\"cinnabar\"", () => {
    render(<AppearanceSection />);

    act(() => screen.getByTestId("theme-option-indigo").click());
    expect(document.documentElement.getAttribute("data-theme")).toBe("indigo");

    act(() => screen.getByTestId("theme-option-cinnabar").click());
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("cinnabar");
  });

  it("刷新后（存储里已有值）选中态与主题都还原", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "indigo");
    render(<AppearanceSection />);

    expect(screen.getByTestId("theme-option-indigo").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("theme-option-cinnabar").getAttribute("aria-pressed")).toBe("false");
  });
});
