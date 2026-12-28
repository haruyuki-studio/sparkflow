// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyTheme,
  DEFAULT_THEME,
  normalizeTheme,
  readStoredTheme,
  storeTheme,
  subscribeTheme,
  THEME_BOOTSTRAP_SCRIPT,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
  themeAttribute,
} from "./theme";

/**
 * 外观主题的取值与落盘（MKACG-1078 AC-1、AC-07-7）。
 *
 * 三套主题只换强调色与「进行中」一对变量，朱砂是默认主题且**不写** `data-theme`；
 * 选择存在浏览器本地，刷新后由根布局的引导脚本还原。
 */
// jsdom 环境里 `import.meta.url` 不是 file: 协议，用运行目录定位仓库根。
const GLOBALS_CSS = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

/** 取 `globals.css` 里某段选择器块。 */
function cssBlock(selector: string): string {
  const block = GLOBALS_CSS.split(`${selector} {`)[1]?.split("}")[0] ?? "";
  return block.trim();
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

describe("THEME_OPTIONS", () => {
  it("三套主题的顺序、名称与说明与原型一致", () => {
    expect(THEME_OPTIONS.map((option) => option.label)).toEqual(["朱砂", "松墨", "靛青"]);
    expect(THEME_OPTIONS.map((option) => option.description)).toEqual([
      "纸白 + 朱砂红",
      "纸白 + 松墨绿",
      "纸白 + 靛青蓝",
    ]);
    expect(DEFAULT_THEME).toBe("cinnabar");
  });

  it("色条上写的强调色与 globals.css 的主题取值一致", () => {
    // 色条是唯一带颜色字面值的组件样式；跟着主题块一起漂就会「选错颜色」。
    for (const option of THEME_OPTIONS) {
      const selector =
        option.value === DEFAULT_THEME
          ? "[data-swatch=\"cinnabar\"]"
          : `[data-swatch="${option.value}"]`;
      const swatchBlock = cssBlock(selector);
      const themeBlock =
        option.value === DEFAULT_THEME ? cssBlock(":root") : cssBlock(`:root[data-theme="${option.value}"]`);
      const token = themeBlock.match(/--accent-strong:\s*(#[0-9a-fA-F]{6});/)?.[1];
      expect(token, `${option.value} 的 --accent-strong`).toBeTruthy();
      expect(swatchBlock).toContain(token as string);
    }
  });
});

describe("normalizeTheme", () => {
  it("认得出的值原样返回", () => {
    expect(normalizeTheme("pine")).toBe("pine");
    expect(normalizeTheme("indigo")).toBe("indigo");
    expect(normalizeTheme("cinnabar")).toBe("cinnabar");
  });

  it("空值、旧值、乱写的值一律退回朱砂", () => {
    for (const raw of [null, undefined, "", "dark", "PIN", 3, {}]) {
      expect(normalizeTheme(raw)).toBe("cinnabar");
    }
  });
});

describe("themeAttribute", () => {
  it("朱砂不写属性，另外两套写主题名", () => {
    expect(themeAttribute("cinnabar")).toBeNull();
    expect(themeAttribute("pine")).toBe("pine");
    expect(themeAttribute("indigo")).toBe("indigo");
  });
});

describe("applyTheme", () => {
  it("切到松墨写上 data-theme，切回朱砂把属性移除", () => {
    applyTheme("pine");
    expect(document.documentElement.getAttribute("data-theme")).toBe("pine");

    applyTheme("indigo");
    expect(document.documentElement.getAttribute("data-theme")).toBe("indigo");

    applyTheme("cinnabar");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });
});

describe("storeTheme / readStoredTheme", () => {
  it("记下的选择下次能读回来", () => {
    storeTheme("indigo");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("indigo");
    expect(readStoredTheme()).toBe("indigo");
  });

  it("没存过时读回朱砂；存了乱写的值也退回朱砂", () => {
    expect(readStoredTheme()).toBe("cinnabar");

    window.localStorage.setItem(THEME_STORAGE_KEY, "neon");
    expect(readStoredTheme()).toBe("cinnabar");
  });
});

describe("subscribeTheme", () => {
  /** 模拟「另一个标签页换了主题」：浏览器只送来键与新值，页面自己得跟着落属性。 */
  function otherTabChanged(key: string, value: string): void {
    window.localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  }

  it("别的标签页换成松墨后，本页的 html 跟着写上 data-theme", () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeTheme(onChange);
    try {
      otherTabChanged(THEME_STORAGE_KEY, "pine");

      expect(document.documentElement.getAttribute("data-theme")).toBe("pine");
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("别的标签页切回朱砂后，本页的 html 把属性去掉", () => {
    applyTheme("indigo");
    const onChange = vi.fn();
    const unsubscribe = subscribeTheme(onChange);
    try {
      otherTabChanged(THEME_STORAGE_KEY, "cinnabar");

      expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("别的标签页动的是别的键时不跟，也不改配色", () => {
    applyTheme("pine");
    const onChange = vi.fn();
    const unsubscribe = subscribeTheme(onChange);
    try {
      otherTabChanged("shiguang.something-else", "indigo");

      expect(onChange).not.toHaveBeenCalled();
      expect(document.documentElement.getAttribute("data-theme")).toBe("pine");
    } finally {
      unsubscribe();
    }
  });

  it("取消订阅后两个事件都不再处理", () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeTheme(onChange);
    unsubscribe();

    otherTabChanged(THEME_STORAGE_KEY, "indigo");
    storeTheme("pine");
    expect(onChange).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });
});

describe("THEME_BOOTSTRAP_SCRIPT", () => {
  /** 跑一次根布局里内联的那段脚本（它必须在内容之前同步生效）。 */
  function runBootstrap(): void {
    new Function(THEME_BOOTSTRAP_SCRIPT)();
  }

  it("存的是松墨时，脚本自己把属性写上去", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "pine");
    runBootstrap();
    expect(document.documentElement.getAttribute("data-theme")).toBe("pine");
  });

  it("存的是朱砂或没存时，脚本不写属性", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "cinnabar");
    runBootstrap();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);

    window.localStorage.removeItem(THEME_STORAGE_KEY);
    runBootstrap();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("存了不认识的值时不写属性（不把乱写的值塞进 DOM）", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "\"><script>");
    runBootstrap();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("localStorage 抛错时不把整页脚本带崩", () => {
    const original = window.localStorage.getItem;
    window.localStorage.getItem = () => {
      throw new Error("storage disabled");
    };
    expect(() => runBootstrap()).not.toThrow();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    window.localStorage.getItem = original;
  });
});
