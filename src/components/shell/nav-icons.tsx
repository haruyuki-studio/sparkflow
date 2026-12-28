import type { ReactNode } from "react";
import type { NavKey } from "./navigation";

/**
 * 顶层导航与顶栏主操作的图标（内联 SVG，不引图标库）。
 *
 * 图形与原型（`docs/design/workbench.md` 对应原型 `prototype.html` 的
 * `#i-home` / `#i-library` / `#i-tasks` / `#i-copy` / `#i-settings` / `#i-plus`）一致：
 * 24 网格、只描边不填充，stroke-width 由使用方给（1.7）。
 * 侧栏（`AppNav`）与底部标签栏（`MobileTabBar`）共用这一份，两处画出来的图形必须一致。
 */
export const NAV_ICON_PATHS: Record<NavKey, ReactNode> = {
  workbench: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
    </>
  ),
  library: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.4" />
      <circle cx="8.6" cy="9.6" r="1.7" />
      <path d="M21 15.4l-4.6-4.6-6.6 6.6" />
    </>
  ),
  tasks: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2.4" />
      <path d="M7.5 10l2 2 4-4" />
      <path d="M14.5 15.5h3" />
    </>
  ),
  copy: <path d="M5 7h14M5 12h14M5 17h8" />,
  settings: (
    <>
      <path d="M4 7h9M18 7h2M4 17h2M11 17h9" />
      <circle cx="15.5" cy="7" r="2.2" />
      <circle cx="8.5" cy="17" r="2.2" />
    </>
  ),
};

/** 顶栏「新建任务」主操作的加号图标。 */
export const PLUS_ICON: ReactNode = <path d="M12 5v14M5 12h14" />;
