import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppNav } from "@/components/shell/AppNav";
import { MobileTabBar } from "@/components/shell/MobileTabBar";
import { TopBar } from "@/components/shell/TopBar";
import { SHELL_COPY } from "@/components/shell/navigation";
import { buttonClass } from "@/components/ui/styles";
import { ToastProvider } from "@/components/ui/Toast";
import { PATHNAME_HEADER } from "@/lib/session-cookie";
import { safeNextPath } from "@/modules/auth/redirect";
import { getCurrentUser } from "@/modules/auth/service";
import { logoutAction } from "./actions";

/**
 * 受保护页面共用的外壳（docs/design/workbench.md §2.2）：
 * ≥720px 是 232px 固定侧栏 + 右侧顶栏与内容区；<720px 收起侧栏，顶层导航换成底部标签栏。
 *
 * - `proxy` 已把原路径写进 `PATHNAME_HEADER`，所以「cookie 过期/被撤销」与「根本没有 cookie」
 *   两条路径都带着同样的 `next`。
 * - 导航、顶栏标题与计数徽标的位置全部来自 `NAV_ITEMS`，新增页面只改 `navigation.ts`。
 * - 计数徽标本阶段没有数据来源（统计接口属后续节点），所以不向导航传 `counts`。
 * - 新增业务页面放进这个 route group 即可自动受保护。
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  if (!user) {
    const requestedPath = (await headers()).get(PATHNAME_HEADER);
    redirect(
      requestedPath
        ? `/login?next=${encodeURIComponent(safeNextPath(requestedPath))}`
        : "/login",
    );
  }

  return (
    <ToastProvider>
      <div className="min-h-screen bg-bg">
        {/*
          跳到主要内容（§9.3 键盘）：Tab 第一下就出现，回车跳过侧栏与标签栏。
          平时 `sr-only` 收起来，聚焦时变成左上角的一块浮层。
        */}
        <a
          href="#main"
          data-testid="skip-link"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-panel focus:px-3 focus:py-2 focus:text-body focus:font-semibold focus:text-ink focus:shadow-pop"
        >
          {SHELL_COPY.skipToContent}
        </a>

        {/* 桌面侧栏：<720px 整体隐藏，顶层导航改由下面的底部标签栏承担。 */}
        <aside
          aria-label={SHELL_COPY.sidebarLabel}
          className="fixed inset-y-0 left-0 z-30 hidden w-[232px] flex-col border-r border-line bg-panel pb-3.5 pt-5 min-[720px]:flex"
        >
          <div className="flex items-center gap-2.5 px-5 pb-5">
            <span
              aria-hidden
              className="flex size-7.5 shrink-0 items-center justify-center rounded-md bg-accent-strong text-body font-bold text-on-inverse"
            >
              {SHELL_COPY.brandMark}
            </span>
            <span className="min-w-0">
              <b className="block text-panel-title font-bold leading-tight text-ink">
                {SHELL_COPY.brandName}
              </b>
              <small className="block text-caption font-medium tracking-wide text-ink-tertiary">
                {SHELL_COPY.brandTagline}
              </small>
            </span>
          </div>

          <AppNav />

          {/* 侧栏底部：当前用户与退出登录（设计契约里的数据摘要需要统计接口，属后续节点）。 */}
          <div className="mt-auto border-t border-line px-5 pt-3">
            <p className="truncate text-footnote text-ink-tertiary" title={user.name}>
              {user.name}
            </p>
            <form action={logoutAction}>
              <button
                type="submit"
                data-testid="sidebar-logout"
                className={buttonClass({
                  variant: "ghost",
                  size: "sm",
                  className: "mt-1 px-0 text-footnote",
                })}
              >
                {SHELL_COPY.logout}
              </button>
            </form>
          </div>
        </aside>

        <div className="min-[720px]:pl-[232px]">
          <TopBar />
          {/*
            内边距按断点走（§5.1）：<720px 16；≥720px 上 26 下 72 左右 32；
            ≥1180px 上 34 下 80 左右 48。窄屏底部留出 96px，固定标签栏不会盖住内容。
            内容本身最宽 1360px 居中，留白在外层，所以内边距从视口边缘算起。
          */}
          <main
            id="main"
            tabIndex={-1}
            className="px-4 py-4 pb-24 min-[720px]:px-8 min-[720px]:pb-[72px] min-[720px]:pt-[26px] min-[1180px]:px-12 min-[1180px]:pb-20 min-[1180px]:pt-[34px]"
          >
            <div className="mx-auto w-full max-w-[1360px]">{children}</div>
          </main>
        </div>

        <MobileTabBar />
      </div>
    </ToastProvider>
  );
}
