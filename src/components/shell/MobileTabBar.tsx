"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  NAV_ITEMS,
  SHELL_COPY,
  isNavActive,
  shouldShowBadge,
  type NavBadgeKey,
} from "./navigation";
import { NAV_ICON_PATHS } from "./nav-icons";

/**
 * 移动端（< 720px）的顶层导航：底部标签栏五个标签（docs/design/workbench.md §2.2）。
 *
 * - 五项入口与侧栏一一对应，顺序一致，文案取 `shortLabel`（「素材库」在窄屏显示为「素材」）；
 *   `aria-label` 用完整的 `label`，屏幕阅读器不会把「素材库」读成「素材」。
 * - 每项 min-height 60px、flex-1 均分宽度，点击区域远大于 44px 的最小触控目标；
 * - 当前项由路径判定：`aria-current="page"` + 强调色加粗文字（§2.2）；
 * - 固定在底部，底部留出 `env(safe-area-inset-bottom)`；页面底部为此留 96px。
 * - 计数徽标只留位置：没有计数或计数为 0 不渲染（PRD 01 MUST 4）。
 */
export interface MobileTabBarProps {
  counts?: Partial<Record<NavBadgeKey, number>>;
}

export function MobileTabBar({ counts = {} }: MobileTabBarProps) {
  const pathname = usePathname() ?? "";

  return (
    <nav
      aria-label={SHELL_COPY.mobileNavLabel}
      data-testid="mobile-tab-bar"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] min-[720px]:hidden"
    >
      {NAV_ITEMS.map((item) => {
        const active = isNavActive(item.href, pathname);
        const badgeCount = item.badge ? counts[item.badge] : undefined;

        return (
          <Link
            key={item.key}
            href={item.href}
            aria-label={item.label}
            aria-current={active ? "page" : undefined}
            data-testid={`mobile-nav-${item.key}`}
            className={[
              "relative flex min-h-[60px] flex-1 flex-col items-center justify-center gap-[3px] py-1.5 text-caption transition-colors",
              active ? "font-semibold text-accent-strong" : "font-medium text-ink-tertiary",
            ].join(" ")}
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-[21px] w-[21px] shrink-0"
            >
              {NAV_ICON_PATHS[item.key]}
            </svg>
            <span>{item.shortLabel}</span>
            {shouldShowBadge(badgeCount) ? (
              <span
                data-testid={`mobile-nav-count-${item.key}`}
                className="absolute left-1/2 top-1.5 ml-1.5 min-w-[17px] rounded-full bg-accent-strong px-1 text-center text-[10px] font-bold leading-[17px] text-on-inverse"
              >
                {badgeCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
