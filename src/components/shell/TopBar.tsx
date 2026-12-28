"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { logoutAction } from "@/app/(app)/actions";
import { buttonClass } from "@/components/ui/styles";
import { SHELL_COPY, findNavItem } from "./navigation";
import { PLUS_ICON } from "./nav-icons";

/**
 * 顶栏（docs/design/workbench.md §2.2）：左侧当前入口的标题与副标题，右侧主操作。
 *
 * - 高度 <720px 56px、≥720px 64px；标题 <720px 17px、≥720px 19px；副标题只在 ≥720px 显示。
 * - 56px 怎么装得下 44px 的控件（MKACG-1079 定稿）：高度用固定的 `h-14`（border-box，
 *   已含 1px 下边框），上下内边距收到 `py-1.5`，44px 的按钮与退出刚好落在 44 + 12 = 56 里；
 *   ≥720px 换成 `h-16`，按钮回落到 36/34px，垂直居中即可。
 * - 主操作是「新建任务」（PRD 01 MUST 5）：工作台、素材库、任务、文案四个入口显示，
 *   <720px 只留图标（文案隐藏），图标按钮带 `aria-label`。
 * - 标题取 `NAV_ITEMS` 里当前入口的名字，所以新增页面只改登记表。
 * - 退出登录在桌面侧栏底部；<720px 侧栏不显示，这里补一个同宽度的「退出」按钮保持可达。
 */
export function TopBar() {
  const pathname = usePathname() ?? "";
  const item = findNavItem(pathname);

  return (
    <header
      data-testid="topbar"
      className="sticky top-0 z-20 flex h-14 items-center gap-2.5 border-b border-line bg-bg px-4 py-1.5 min-[720px]:h-16 min-[720px]:gap-4 min-[720px]:px-8"
    >
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <p className="whitespace-nowrap text-heading font-semibold text-ink min-[720px]:text-appbar">
          {item?.label ?? ""}
        </p>
        <span className="hidden truncate text-footnote text-ink-tertiary min-[720px]:inline">
          {item?.subtitle ?? ""}
        </span>
      </div>
      <div className="flex flex-none items-center gap-1.5">
        {item?.mainAction ? (
          <Link
            href="/tasks/new"
            aria-label={SHELL_COPY.mainAction}
            data-testid="topbar-main-action"
            className={buttonClass({
              variant: "primary",
              size: "sm",
              className: "min-h-11 min-[720px]:min-h-9",
            })}
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              {PLUS_ICON}
            </svg>
            <span className="hidden min-[720px]:inline">{SHELL_COPY.mainAction}</span>
          </Link>
        ) : null}
        <form action={logoutAction} className="min-[720px]:hidden">
          <button
            type="submit"
            data-testid="topbar-logout"
            className={buttonClass({
              variant: "ghost",
              size: "sm",
              className: "min-h-11 px-2.5 text-footnote",
            })}
          >
            {SHELL_COPY.logout}
          </button>
        </form>
      </div>
    </header>
  );
}
