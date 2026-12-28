import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 设计系统的回归护栏（MKACG-1066）。
 *
 * - AC-D-1：页面源码里不出现 Tailwind 默认色阶、默认字号阶梯、多档阴影与颜色字面值。
 * - AC-D-2：`docs/design/tokens.md` 与 `globals.css` 的变量一一对应；`components.md` 登记每个通用组件。
 * - AC-D-3：三套主题只替换 4 个强调变量与「进行中」一对；默认主题不写 `data-theme`。
 * - AC-D-6：正文 ≥4.5:1，大字号、控件边框与焦点环 ≥3:1；比值由变量值当场计算，不信文档里的数字。
 *
 * 检查对象是源码文本与设计变量本身，不依赖浏览器；浏览器里的真实取色由
 * `tests/e2e/design.spec.ts` 覆盖焦点、悬停与窄屏，两处互补。
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const GLOBALS_CSS = readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");
const LAYOUT = readFileSync(path.join(ROOT, "src/app/layout.tsx"), "utf8");
const TOKENS_DOC = readFileSync(path.join(ROOT, "docs/design/tokens.md"), "utf8");
const COMPONENTS_DOC = readFileSync(path.join(ROOT, "docs/design/components.md"), "utf8");

/** 解析一段 CSS 选择器块里的变量声明。 */
function declarationsOf(block: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    declarations.set(match[1], match[2].trim());
  }
  return declarations;
}

/** `globals.css` 里 `:root { … }` 的变量声明（默认主题的字面值来源）。 */
function rootDeclarations(): Map<string, string> {
  return declarationsOf(GLOBALS_CSS.split(":root {")[1]?.split("}")[0] ?? "");
}

/** 某一套主题的 `:root[data-theme="…"] { … }` 声明（`:root {` 不会被这个选择器撞上）。 */
function themeBlock(theme: string): string {
  const marker = `:root[data-theme="${theme}"] {`;
  return GLOBALS_CSS.split(marker)[1]?.split("}")[0] ?? "";
}

function themeDeclarations(theme: string): Map<string, string> {
  return declarationsOf(themeBlock(theme));
}

/** `@theme inline` 的映射表：class 名靠它生成。 */
function mappedDeclarations(): Map<string, string> {
  return declarationsOf(GLOBALS_CSS.split("@theme inline {")[1]?.split("\n}")[0] ?? "");
}

/** 文档里以反引号写出的变量名。 */
function documentedIn(doc: string): Set<string> {
  return new Set([...doc.matchAll(/`(--[a-z0-9-]+)`/g)].map((match) => match[1]));
}

function walk(dir: string, visit: (file: string) => void): void {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, visit);
      continue;
    }
    if (/\.(ts|tsx)$/.test(entry)) visit(full);
  }
}

interface SourceFile {
  file: string;
  source: string;
  isTest: boolean;
}

function sourceFiles(): SourceFile[] {
  const files: SourceFile[] = [];
  walk(path.join(ROOT, "src"), (file) => {
    files.push({
      file: path.relative(ROOT, file),
      source: readFileSync(file, "utf8"),
      isTest: /\.test\.(ts|tsx)$/.test(file),
    });
  });
  return files;
}

const PALETTES = [
  "zinc",
  "gray",
  "slate",
  "neutral",
  "stone",
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
];

/** AC-D-1 原文的检查：默认色阶（含颜色深浅数字）。 */
const AC_D1 = new RegExp(`(?:${PALETTES.join("|")})-[0-9]{2,3}`, "g");
/** 更宽的检查：任何带前后缀的默认色阶都算（含 hover:/focus: 前缀与 border-t- 这类方向前缀）。 */
const ANY_PALETTE = new RegExp(
  `[a-z-]*(?:${PALETTES.join("|")})-[0-9]{2,3}(?:/[0-9]{1,3})?`,
  "g",
);
/** 不用 Tailwind 默认字号阶梯。 */
const DEFAULT_TEXT_SCALE = /\btext-(?:xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)\b/g;
/** 阴影只有明确用途的四档，不用默认多档。 */
const DEFAULT_SHADOWS = /\bshadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner)\b/g;

function collect(files: SourceFile[], pattern: RegExp): string[] {
  const hits: string[] = [];
  for (const { file, source } of files) {
    for (const match of source.matchAll(pattern)) {
      hits.push(`${file}: ${match[0]}`);
    }
  }
  return hits;
}

describe("AC-D-1 页面源码只用设计变量", () => {
  it("src 里不存在 Tailwind 默认色阶（含 hover/focus 等前缀与测试文件）", () => {
    expect(collect(sourceFiles(), AC_D1)).toEqual([]);
  });

  it("非测试源码里不存在任何形式的默认色阶", () => {
    const production = sourceFiles().filter((entry) => !entry.isTest);
    expect(collect(production, ANY_PALETTE)).toEqual([]);
  });

  it("非测试源码里不写默认字号阶梯与多档阴影", () => {
    const production = sourceFiles().filter((entry) => !entry.isTest);
    expect(collect(production, DEFAULT_TEXT_SCALE)).toEqual([]);
    expect(collect(production, DEFAULT_SHADOWS)).toEqual([]);
  });

  it("颜色字面值只允许出现在 globals.css", () => {
    const production = sourceFiles().filter((entry) => !entry.isTest);
    const offenders = production
      .filter(({ source }) => /#[0-9a-fA-F]{3,8}\b/.test(source))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });
});

describe("AC-D-2 tokens 文档与 globals.css 一一对应", () => {
  it(":root 里的每个变量都在 tokens.md 里，且文档不写多余的 :root 变量", () => {
    const root = rootDeclarations();
    const documented = documentedIn(TOKENS_DOC);

    const missingInDoc = [...root.keys()].filter((name) => !documented.has(name));
    expect(missingInDoc, "globals.css 有、tokens.md 缺").toEqual([]);

    // 文档里用反引号写出的 `--x`，除了只存在于 @theme 的字号/圆角/阴影/动效与映射名、通配写法，
    // 都必须真的存在于 :root。
    const THEME_ONLY = [
      "--color-",
      "--text-",
      "--radius-",
      "--shadow-",
      "--duration-",
      "--default-",
    ];
    const documentedRootLike = [...documented].filter(
      (name) =>
        !THEME_ONLY.some((prefix) => name.startsWith(prefix)) &&
        !name.endsWith("--line-height") &&
        !name.includes("-*"),
    );
    const missingInCss = documentedRootLike.filter((name) => !root.has(name));
    expect(missingInCss, "tokens.md 有、globals.css 缺").toEqual([]);
  });

  it("每个颜色变量都有对应的 @theme 映射（class 才能用）", () => {
    const root = rootDeclarations();
    const mapped = mappedDeclarations();
    const colorTokens = [...root.keys()].filter(
      (name) =>
        !name.startsWith("--text-") &&
        !name.startsWith("--radius-") &&
        !name.startsWith("--shadow-") &&
        !name.startsWith("--duration-") &&
        !name.startsWith("--default-"),
    );
    expect(colorTokens.length).toBeGreaterThan(20);

    for (const name of colorTokens) {
      expect(mapped.has(`--color-${name.slice(2)}`), `缺少 --color-${name.slice(2)} 映射`).toBe(true);
      expect(mapped.get(`--color-${name.slice(2)}`)).toBe(`var(${name})`);
    }
  });

  it("字号、圆角、阴影、动效变量都在文档里登记", () => {
    const documented = documentedIn(TOKENS_DOC);
    const mapped = mappedDeclarations();

    const required = [...mapped.keys()].filter(
      (name) =>
        (name.startsWith("--text-") && !name.endsWith("--line-height")) ||
        name.startsWith("--radius-") ||
        name.startsWith("--shadow-") ||
        name.startsWith("--duration-") ||
        name.startsWith("--default-"),
    );
    expect(required.length).toBeGreaterThan(0);

    const missing = required.filter((name) => !documented.has(name));
    expect(missing, "tokens.md 未登记的 @theme 变量").toEqual([]);
  });

  it("components.md 存在且写到了每个通用组件", () => {
    expect(COMPONENTS_DOC.length).toBeGreaterThan(500);
    for (const name of [
      "Button",
      "INPUT_CLASS",
      "TEXTAREA_CLASS",
      "SELECT_CLASS",
      "CHECKBOX_CLASS",
      "Panel",
      "Pill",
      "Dialog",
      "Toast",
      "EmptyState",
      "LoadingState",
      "ErrorState",
    ]) {
      expect(COMPONENTS_DOC, `components.md 缺少 ${name}`).toContain(name);
    }
  });
});

/** 类名家族 → `@theme` 里的变量族。 */
const CLASS_FAMILIES: Record<string, string> = {
  bg: "color",
  text: "text",
  border: "color",
  ring: "color",
  outline: "color",
  fill: "color",
  accent: "color",
  shadow: "shadow",
  rounded: "radius",
  duration: "duration",
};

/** 方位与圆角前缀：`border-t-ink-secondary`、`rounded-r-sm` 先剥掉再比。 */
const SIDE_PREFIX = /^(?:t|b|l|r|x|y|s|e|tl|tr|bl|br|ss|se|es|ee)-/;
/** 纯方位（`border-t`）与纯线宽（`border-2`）不是令牌。 */
const SIDE_ONLY = /^(?:t|b|l|r|x|y|s|e|tl|tr|bl|br|ss|se|es|ee)$/;
const WIDTH_ONLY = /^[0-9]+$/;

/** Tailwind 内建的后缀，不属于项目令牌。 */
const BUILTIN_SUFFIXES: Record<string, Set<string>> = {
  color: new Set([
    "transparent",
    "current",
    "inherit",
    "none",
    "auto",
    "white",
    "black",
    "dashed",
    "dotted",
    "double",
    "solid",
    "hidden",
    "inset",
    /* 背景图片与裁切：`bg-cover`、`bg-center`、`bg-clip-text` 这类是 Tailwind 内建的图片工具类。 */
    "cover",
    "contain",
    "center",
    "clip-border",
    "clip-padding",
    "clip-content",
    "clip-text",
    "no-repeat",
    "repeat",
    /* 表格边框合并：`border-collapse` / `border-separate` 不是颜色，也不是令牌。 */
    "collapse",
    "separate",
  ]),
  text: new Set(["center", "left", "right", "justify", "start", "end", "balance", "pretty", "wrap", "nowrap", "ellipsis", "clip"]),
  radius: new Set(["none", "full"]),
  shadow: new Set(["none", "sm", "md", "lg", "xl", "2xl", "xs", "2xs", "inner"]),
  duration: new Set(["75", "100", "150", "200", "300", "500", "700", "1000"]),
};

/** 只认字符串字面量里的类名：注释里的散文（“实心 accent-strong”）不算引用。 */
const STRING_LITERAL = /"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g;
const TOKEN_CLASS =
  /(?<![\w-])(bg|text|border|ring|outline|fill|accent|shadow|rounded|duration)-([a-z0-9][a-z0-9-]*)/g;

/** 护栏自己用反例样本做自检，扫描源码时跳过。 */
const GUARD_FILE = "src/components/ui/design-tokens.test.ts";

/** `@theme inline` 定义出来的 class 后缀，按家族分组。 */
function definedTokenClasses(): Map<string, Set<string>> {
  const defined = new Map<string, Set<string>>();
  const add = (family: string, name: string) => {
    const bucket = defined.get(family) ?? new Set<string>();
    bucket.add(name);
    defined.set(family, bucket);
  };

  for (const name of mappedDeclarations().keys()) {
    if (name.startsWith("--color-")) add("color", name.slice("--color-".length));
    else if (name.startsWith("--text-") && !name.endsWith("--line-height")) {
      add("text", name.slice("--text-".length));
    } else if (name.startsWith("--radius-")) add("radius", name.slice("--radius-".length));
    else if (name.startsWith("--shadow-")) add("shadow", name.slice("--shadow-".length));
    else if (name.startsWith("--duration-")) add("duration", name.slice("--duration-".length));
  }
  return defined;
}

/** 一段源码引用到、但 `@theme` 里没有定义的令牌 class。 */
function undefinedTokenRefs(source: string): string[] {
  const defined = definedTokenClasses();
  const refs: string[] = [];

  for (const literal of source.matchAll(STRING_LITERAL)) {
    const strings = literal[1] ?? literal[2] ?? literal[3] ?? "";
    for (const match of strings.matchAll(TOKEN_CLASS)) {
      const [className, family, rawSuffix] = match;
      if (SIDE_ONLY.test(rawSuffix) || WIDTH_ONLY.test(rawSuffix)) continue;
      const side = rawSuffix.match(SIDE_PREFIX);
      const suffix = side ? rawSuffix.slice(side[0].length) : rawSuffix;
      if (suffix === "") continue;

      const familyGroup = CLASS_FAMILIES[family];
      const known =
        defined.get(familyGroup)?.has(suffix) ||
        BUILTIN_SUFFIXES[familyGroup]?.has(suffix) ||
        // `text-` 既可能是字号，也可能是颜色。
        (family === "text" && (defined.get("color")?.has(suffix) || BUILTIN_SUFFIXES.color.has(suffix)));
      if (!known) refs.push(className);
    }
  }
  return refs;
}

describe("AC-D-2 源码引用的令牌 class 都有定义", () => {
  it("src 里不存在指向已删除档位的令牌 class", () => {
    const offenders = sourceFiles()
      .filter(({ file }) => file !== GUARD_FILE)
      .flatMap(({ file, source }) => undefinedTokenRefs(source).map((className) => `${file}: ${className}`));
    expect(offenders, "这些 class 在 @theme 里没有对应变量，页面不会生成任何样式").toEqual([]);
  });

  it("护栏能认出被删掉的档位名（自检，防止正则被改坏）", () => {
    expect(undefinedTokenRefs('<b className="block text-body-lg font-bold text-ink">')).toEqual(["text-body-lg"]);
    expect(undefinedTokenRefs('<i className="bg-status-generating shadow-panel">')).toEqual([
      "bg-status-generating",
      "shadow-panel",
    ]);
    expect(undefinedTokenRefs('<p className="text-panel-title bg-accent-strong border-t-ink-secondary border-r">')).toEqual([]);
    // 内建的图片与表格工具类不该被当成「已删除的令牌档位」。
    expect(
      undefinedTokenRefs('<i className="bg-cover bg-center bg-clip-text border-collapse border-separate">'),
    ).toEqual([]);
  });
});

describe("AC-D-3 三套主题", () => {
  const root = rootDeclarations();
  const themes = ["pine", "indigo"];

  it("默认主题是朱砂：html 上不写 data-theme", () => {
    expect(LAYOUT).toContain("<html");
    expect(LAYOUT).not.toContain("data-theme");
    // `:root` 就是默认主题，不该另有一段 `data-theme="cinnabar"` 的选择器。
    expect(GLOBALS_CSS).not.toContain(':root[data-theme="cinnabar"]');
    expect(GLOBALS_CSS).toContain("--accent: #d63a2c;");
  });

  it("每套主题只替换 4 个强调变量与「进行中」一对", () => {
    const expected = [
      "--accent",
      "--accent-strong",
      "--accent-deep",
      "--accent-soft",
      "--status-running",
      "--status-running-soft",
    ];
    for (const theme of themes) {
      const block = themeBlock(theme);
      expect(block, `globals.css 缺少 ${theme} 主题块`).not.toBe("");
      const declarations = themeDeclarations(theme);
      expect([...declarations.keys()].sort(), `${theme} 替换的变量组`).toEqual(
        [...expected].sort(),
      );
      for (const name of expected) {
        // 每套主题都真的改了值，不是照抄默认主题。
        expect(declarations.get(name), `${theme} 的 ${name} 未覆盖默认值`).not.toBe(root.get(name));
      }
    }
  });

  it("主题变量都有 @theme 映射，且 @theme 用 inline 让切换按元素重取值", () => {
    const mapped = mappedDeclarations();
    for (const theme of themes) {
      for (const name of themeDeclarations(theme).keys()) {
        expect(mapped.get(`--color-${name.slice(2)}`), `缺少 --color-${name.slice(2)} 映射`).toBe(
          `var(${name})`,
        );
      }
    }
    expect(GLOBALS_CSS).toContain("@theme inline {");
  });
});

describe("AC-D-6 对比度", () => {
  const root = rootDeclarations();

  /** 一套主题的完整变量表：默认主题 = `:root`，其余 = `:root` + 主题块覆盖。 */
  function paletteOf(theme: string | null): Map<string, string> {
    const merged = new Map(root);
    if (theme) for (const [name, value] of themeDeclarations(theme)) merged.set(name, value);
    return merged;
  }

  /** 取变量值，允许一层 `var(--x)` 引用。 */
  function valueOf(palette: Map<string, string>, name: string): string {
    const raw = palette.get(name);
    if (!raw) throw new Error(`未定义的设计变量：${name}`);
    const reference = raw.match(/^var\((--[a-z0-9-]+)\)$/);
    if (!reference) return raw;
    const target = palette.get(reference[1]);
    if (!target) throw new Error(`未定义的设计变量：${reference[1]}`);
    return target;
  }

  function luminance(hex: string): number {
    const digits = hex.replace("#", "");
    const channels = [0, 2, 4].map((index) => parseInt(digits.slice(index, index + 2), 16) / 255);
    const [r, g, b] = channels.map((channel) =>
      channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function ratio(palette: Map<string, string>, foreground: string, background: string): number {
    const [lighter, darker] = [
      luminance(valueOf(palette, foreground)),
      luminance(valueOf(palette, background)),
    ].sort((a, b) => b - a);
    return (lighter + 0.05) / (darker + 0.05);
  }

  type Pair = [string, string];

  /** 承担正文与标签文字的组合：≥4.5:1。 */
  const TEXT_PAIRS: Pair[] = [
    ["--ink", "--panel"],
    ["--ink", "--bg"],
    ["--ink", "--soft"],
    ["--ink-secondary", "--panel"],
    ["--ink-secondary", "--bg"],
    ["--ink-tertiary", "--panel"],
    ["--ink-tertiary", "--bg"],
    ["--ink-tertiary", "--soft"],
    ["--on-inverse", "--accent-strong"],
    ["--on-inverse", "--accent-deep"],
    ["--accent-strong", "--panel"],
    ["--accent-strong", "--bg"],
    ["--accent-strong", "--accent-soft"],
    ["--positive", "--positive-soft"],
    ["--positive", "--panel"],
    ["--warning", "--warning-soft"],
    ["--warning", "--panel"],
    ["--danger", "--danger-soft"],
    ["--danger", "--panel"],
    ["--status-draft", "--status-draft-soft"],
    ["--status-running", "--status-running-soft"],
    ["--status-review", "--status-review-soft"],
    ["--status-done", "--status-done-soft"],
  ];

  /** 控件边框、焦点环与图形：≥3:1。 */
  const CONTROL_PAIRS: Pair[] = [
    ["--focus", "--panel"],
    ["--focus", "--bg"],
    ["--control-border", "--panel"],
    ["--control-border", "--bg"],
    ["--accent", "--panel"],
    ["--accent", "--bg"],
  ];

  /** 装饰性分隔线：不承担控件识别，只公布实测值。 */
  const DECORATIVE_PAIRS: Pair[] = [
    ["--line", "--panel"],
    ["--line-strong", "--panel"],
  ];

  /** 主题替换后的同一组组合（强调色承载文字与图形）。 */
  const THEME_PAIRS: Pair[] = [
    ["--on-inverse", "--accent-strong"],
    ["--accent-strong", "--panel"],
    ["--accent-strong", "--bg"],
    ["--accent-strong", "--accent-soft"],
    ["--accent", "--panel"],
    ["--accent", "--bg"],
    ["--on-inverse", "--accent-deep"],
    ["--status-running", "--status-running-soft"],
  ];

  it("默认主题：正文与标签文字 ≥4.5:1", () => {
    const palette = paletteOf(null);
    for (const [foreground, background] of TEXT_PAIRS) {
      expect(ratio(palette, foreground, background), `${foreground} / ${background}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it("默认主题：控件边框与焦点环 ≥3:1", () => {
    const palette = paletteOf(null);
    for (const [foreground, background] of CONTROL_PAIRS) {
      expect(ratio(palette, foreground, background), `${foreground} / ${background}`).toBeGreaterThanOrEqual(
        3,
      );
    }
  });

  it("三套主题的强调色组合都过线", () => {
    for (const theme of [null, "pine", "indigo"]) {
      const palette = paletteOf(theme);
      for (const [foreground, background] of THEME_PAIRS) {
        expect(
          ratio(palette, foreground, background),
          `${theme ?? "朱砂"} 的 ${foreground} / ${background}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  /**
   * 把 tokens.md 的表格行按单元格切开，只留「第一格就是这一组组合」的行。
   * 按行取比值而不是全文 `toContain`：全文匹配会被别处的同数字蒙过，起不到锁定作用。
   */
  function rowsFor(foreground: string, background: string): string[][] {
    const label = `\`${foreground}\` / \`${background}\``;
    return TOKENS_DOC.split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("|") && line.endsWith("|"))
      .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
      .filter((cells) => cells[0] === label);
  }

  it("tokens.md 公布的比值与当场计算结果一致（逐行锁定，不靠别处的同数字）", () => {
    const palettes: Array<[string | null, Pair[]]> = [
      [null, [...TEXT_PAIRS, ...CONTROL_PAIRS, ...DECORATIVE_PAIRS]],
      ["pine", THEME_PAIRS],
      ["indigo", THEME_PAIRS],
    ];
    for (const [theme, pairs] of palettes) {
      const palette = paletteOf(theme);
      for (const [foreground, background] of pairs) {
        const published = ratio(palette, foreground, background).toFixed(2);
        const rows = rowsFor(foreground, background);
        const name = `${foreground} / ${background}`;
        if (theme === null) {
          // 默认色阶表：| 组合 | 比值 | 判定 |（判定列不是数字）
          const row = rows.find((cells) => Number.isNaN(Number(cells[2])));
          expect(row, `tokens.md 缺少 ${name} 的默认色阶表行`).toBeDefined();
          expect(row?.[1], `tokens.md 该行公布的 ${name} 比值是 ${row?.[1]}，实测是 ${published}`).toBe(
            published,
          );
        } else {
          // 主题表：| 组合 | 松墨 | 靛青 |
          const row = rows.find((cells) => !Number.isNaN(Number(cells[2])));
          expect(row, `tokens.md 缺少 ${name} 的主题表行`).toBeDefined();
          const column = theme === "pine" ? 1 : 2;
          expect(
            row?.[column],
            `tokens.md 该行 ${theme} 列的 ${name} 比值是 ${row?.[column]}，实测是 ${published}`,
          ).toBe(published);
        }
      }
    }
  });
});
