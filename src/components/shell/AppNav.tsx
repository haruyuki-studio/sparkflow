"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  NAV_GROUPS,
  NAV_ITEMS,
  SHELL_COPY,
  isNavActive,
  shouldShowBadge,
  type NavBadgeKey,
} from "./navigation";
import { NAV_ICON_PATHS } from "./nav-icons";

/**
 * 桌面侧栏导航（docs/design/workbench.md §2.2）。
 *
 * 1. 五项入口分两段（工作区四入口 + 配置一段），顺序与 `NAV_ITEMS` 一致，
 *    键盘 Tab 依次经过，不靠 DOM 顺序手工维护。
 * 2. 当前项由路径判定并高亮：`--soft` 底色、字重 650、左侧 3×20 强调条（§2.2）。
 * 3. 计数徽标只留位置：`counts` 默认空，没有计数或计数为 0 不渲染（PRD 01 MUST 4）。
 * 4. 只服务 ≥720px 的桌面侧栏：<720px 时侧栏整体不显示，顶层导航换成 `MobileTabBar`。
 */
export interface AppNavProps {
  counts?: Partial<Record<NavBadgeKey, number>>;
}

export function AppNav({ counts = {} }: AppNavProps) {
  const pathname = usePathname() ?? "";

  return (
    <div className="flex flex-col">
      {NAV_GROUPS.map((group) => (
        <section key={group.key}>
          <p className="px-5 pb-1.5 pt-4 text-caption font-semibold tracking-wide text-ink-tertiary">
            {group.label}
          </p>
          <nav
            aria-label={group.key === "config" ? SHELL_COPY.configNavLabel : SHELL_COPY.navLabel}
            className="flex flex-col gap-0.5 px-2.5"
          >
            {NAV_ITEMS.filter((item) => item.group === group.key).map((item) => {
              const active = isNavActive(item.href, pathname);
              const badgeCount = item.badge ? counts[item.badge] : undefined;

              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  data-testid={`nav-${item.key}`}
                  className={[
                    "relative flex min-h-10 items-center gap-2.5 rounded-md px-2.5 text-body transition-colors",
                    active
                      ? "bg-soft font-semibold text-ink"
                      : "font-medium text-ink-secondary hover:bg-soft hover:text-ink",
                  ].join(" ")}
                >
                  {active ? (
                    <span
                      aria-hidden
                      className="absolute -left-2.5 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-sm bg-accent-strong"
                    />
                  ) : null}
                  <svg
                    aria-hidden
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.7}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-[18px] w-[18px] shrink-0"
                  >
                    {NAV_ICON_PATHS[item.key]}
                  </svg>
                  <span>{item.label}</span>
                  {shouldShowBadge(badgeCount) ? (
                    <span
                      data-testid={`nav-count-${item.key}`}
                      className={[
                        "ml-auto min-w-5 rounded-full px-1.5 text-center text-caption",
                        active ? "bg-panel text-ink-secondary" : "bg-soft text-ink-tertiary",
                      ].join(" ")}
                    >
                      {badgeCount}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
        </section>
      ))}
    </div>
  );
}
