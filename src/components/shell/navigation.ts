/**
 * 顶层导航的唯一登记表（docs/design/workbench.md §2.2、§7）。
 *
 * 侧栏（`AppNav`）、移动端底部标签栏（`MobileTabBar`）与顶栏标题（`TopBar`）都只读这一份数据，
 * 新增页面时在这里加一项，三处一起跟上，不再分别改三个文件。
 *
 * 计数徽标：`badge` 指向将来统计接口的哪个字段（docs/prd/01-workbench.md MUST 4）。
 * 统计接口属于后续节点（工作台统计），本阶段没有数据来源，所以三处都不渲染徽标；
 * 计数为 0 时也不渲染（同一 MUST 4），渲染规则集中在 `shouldShowBadge`。
 */
export type NavKey = "workbench" | "library" | "tasks" | "copy" | "settings";

/** 侧栏里的两段：工作区四入口、配置一段（设置）。 */
export type NavGroupKey = "workspace" | "config";

/** 计数徽标的来源字段名，与将来统计接口的字段一一对应。 */
export type NavBadgeKey = "library" | "tasks" | "copy";

export interface NavItem {
  key: NavKey;
  href: string;
  /** 侧栏与顶栏用的完整文案。 */
  label: string;
  /** 移动端底部标签栏用的短文案（宽度只有 1/5 屏）。 */
  shortLabel: string;
  group: NavGroupKey;
  /** 顶栏副标题；顶栏标题就是 `label`。 */
  subtitle: string;
  /** 顶栏是否显示「新建任务」主操作（设置页没有）。 */
  mainAction: boolean;
  badge: NavBadgeKey | null;
}

export const NAV_GROUPS: readonly { key: NavGroupKey; label: string }[] = [
  { key: "workspace", label: "工作区" },
  { key: "config", label: "配置" },
];

export const NAV_ITEMS: readonly NavItem[] = [
  {
    key: "workbench",
    href: "/workbench",
    label: "工作台",
    shortLabel: "工作台",
    group: "workspace",
    subtitle: "今日图片任务",
    mainAction: true,
    badge: null,
  },
  {
    key: "library",
    href: "/library",
    label: "素材库",
    shortLabel: "素材",
    group: "workspace",
    subtitle: "图案源图 · 场景底图 · 白底底图",
    mainAction: true,
    badge: "library",
  },
  {
    key: "tasks",
    href: "/tasks",
    label: "任务",
    shortLabel: "任务",
    group: "workspace",
    subtitle: "五步流程 · 校验 · 交付",
    mainAction: true,
    badge: "tasks",
  },
  {
    key: "copy",
    href: "/copy",
    label: "文案",
    shortLabel: "文案",
    group: "workspace",
    subtitle: "商品名 · 材质名 · 营销文案",
    mainAction: true,
    badge: "copy",
  },
  {
    key: "settings",
    href: "/settings",
    label: "设置",
    shortLabel: "设置",
    group: "config",
    subtitle: "模型网关 · 规则 · 默认参数",
    mainAction: false,
    badge: null,
  },
];

export const SHELL_COPY = {
  brandMark: "拾",
  brandName: "拾光",
  brandTagline: "图片任务工作台",
  sidebarLabel: "应用侧栏",
  navLabel: "主导航",
  configNavLabel: "配置导航",
  /** 移动端底部标签栏的无障碍名称（<720px 时它是唯一的顶层导航）。 */
  mobileNavLabel: "底部导航",
  mainAction: "新建任务",
  logout: "退出登录",
  /** 键盘跳过导航的链接文案（§9.3「跳到主要内容」）。 */
  skipToContent: "跳到主要内容",
} as const;

/** 当前路径是否属于该导航项：命中自身或以自身为前缀的子路径。 */
export function isNavActive(href: string, pathname: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** 当前路径落在哪个顶层入口上；没有命中时返回 `null`（例如后续节点的向导页）。 */
export function findNavItem(pathname: string): NavItem | null {
  return NAV_ITEMS.find((item) => isNavActive(item.href, pathname)) ?? null;
}

/** 计数徽标是否渲染：没有计数、或计数为 0 时不渲染（docs/prd/01-workbench.md MUST 4）。 */
export function shouldShowBadge(count: number | null | undefined): count is number {
  return typeof count === "number" && count > 0;
}
