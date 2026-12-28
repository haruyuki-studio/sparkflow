/**
 * 外观三套主题的取值与切换（docs/prd/07-settings.md「页面结构」第 1 项、AC-07-7）。
 *
 * 主题不进设置登记表：`src/modules/setting/registry.ts` 只管通用规则、功能开关与默认参数，
 * 主题的选择存在浏览器 `localStorage` 里，刷新时由根布局的引导脚本立刻还原成
 * `<html data-theme>`，不必等 React 挂载，避免先出朱砂再跳成松墨。
 *
 * 朱砂是默认主题：`<html>` 上不写 `data-theme` 属性（`globals.css` 的 `:root` 就是朱砂），
 * 切回朱砂是移除属性，不是写 `data-theme="cinnabar"`。
 */
export type ThemeName = "cinnabar" | "pine" | "indigo";

/** 浏览器本地存放主题名的键。 */
export const THEME_STORAGE_KEY = "shiguang.theme";

export const DEFAULT_THEME: ThemeName = "cinnabar";

/** 三套主题的顺序、名称与说明与原型设置页一致（docs/design/workbench.md §7.7）。 */
export const THEME_OPTIONS = [
  { value: "cinnabar", label: "朱砂", description: "纸白 + 朱砂红" },
  { value: "pine", label: "松墨", description: "纸白 + 松墨绿" },
  { value: "indigo", label: "靛青", description: "纸白 + 靛青蓝" },
] as const satisfies readonly { value: ThemeName; label: string; description: string }[];

/** 浏览器里存的值可能是手改的、旧版本的、压根没有的，一律退回默认主题。 */
export function normalizeTheme(raw: unknown): ThemeName {
  const option = THEME_OPTIONS.find((item) => item.value === raw);
  return option ? option.value : DEFAULT_THEME;
}

/** 要写到 `<html>` 上的主题名；默认主题返回 `null`，表示不写属性。 */
export function themeAttribute(theme: ThemeName): ThemeName | null {
  return theme === DEFAULT_THEME ? null : theme;
}

/** 读浏览器里记着的主题。隐私模式下 `localStorage` 会抛，按默认主题处理。 */
export function readStoredTheme(): ThemeName {
  try {
    return normalizeTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/** 同一标签页里换主题时通知界面刷新选中态（`storage` 事件只在别的标签页触发）。 */
const THEME_EVENT = "shiguang:theme";

/** 服务端与首次渲染都按默认主题画：真正的选择在浏览器里读，读到了再纠正。 */
export function serverTheme(): ThemeName {
  return DEFAULT_THEME;
}

/**
 * `useSyncExternalStore` 的订阅：本标签页换主题、别的标签页换主题都要跟。
 *
 * 两条路径不一样，不能共用同一个回调：
 * - 本标签页（`THEME_EVENT`）：点击时 `AppearanceSection` 已经把主题落到 `<html>` 上了。
 * - 别的标签页（`storage`）：这里只收到「值变了」，页面自己的 `<html>` 还是旧配色，
 *   所以先按新值 `applyTheme` 再通知重渲染，否则选中态变了、整页配色不变。
 */
export function subscribeTheme(onChange: () => void): () => void {
  const followThisTab = () => {
    onChange();
  };
  const followOtherTab = (event: StorageEvent) => {
    // `key` 为 null 是 `localStorage.clear()`，主题也一起被清掉，按默认主题跟一次。
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    applyTheme(readStoredTheme());
    onChange();
  };

  window.addEventListener(THEME_EVENT, followThisTab);
  window.addEventListener("storage", followOtherTab);
  return () => {
    window.removeEventListener(THEME_EVENT, followThisTab);
    window.removeEventListener("storage", followOtherTab);
  };
}

/** 记下选择。写不进去（禁用了站点数据）时主题仍然当场生效，只是刷新后不保留。 */
export function storeTheme(theme: ThemeName): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // 无痕模式或存储已满：不打断切换。
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}
/** 把主题落到 `<html>` 上：三套主题只换强调色与「进行中」一对变量，其余令牌不动。 */
export function applyTheme(theme: ThemeName): void {
  const attribute = themeAttribute(theme);
  const root = window.document.documentElement;
  if (attribute === null) {
    root.removeAttribute("data-theme");
    return;
  }
  root.setAttribute("data-theme", attribute);
}

/**
 * 根布局首帧执行的引导脚本：在 `<body>` 的内容之前同步跑一次，按 `localStorage` 还原主题。
 *
 * 写成字符串常量而不是在 `layout.tsx` 里手写主题名：默认主题不写属性这条规则由
 * `src/components/ui/design-tokens.test.ts`（AC-D-3）盯着，脚本里只有「读出存过的值」。
 */
export const THEME_BOOTSTRAP_SCRIPT = [
  "(function(){try{",
  `var stored=window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});`,
  `var themes=${JSON.stringify(THEME_OPTIONS.map((option) => option.value))};`,
  `if(themes.indexOf(stored)!==-1&&stored!==${JSON.stringify(DEFAULT_THEME)}){`,
  "window.document.documentElement.setAttribute(\"data-theme\",stored);",
  "}",
  "}catch(error){}})();",
].join("");
