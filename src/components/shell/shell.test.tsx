// @vitest-environment jsdom
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppNav } from "./AppNav";
import { MobileTabBar } from "./MobileTabBar";
import { TopBar } from "./TopBar";

/**
 * 外壳三块的 DOM 契约（docs/design/workbench.md §2.2、MKACG-1068 AC-3）：
 * 五项入口与顺序、当前项 `aria-current="page"`、顶栏主操作、计数徽标的位置。
 *
 * 断点排版（232px 侧栏、64px 顶栏、60px 标签、48px 页边距）与真实键盘 Tab 顺序
 * 依赖真实布局，由 `tests/e2e/nav.spec.ts` 在 Chromium 里断言。
 */
const currentPath = vi.hoisted(() => ({ value: "/workbench" }));

vi.mock("next/navigation", () => ({ usePathname: () => currentPath.value }));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: { href: string; children?: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
// 顶栏引用的是 route group 下的 server action，单测里换成空实现。
vi.mock("@/app/(app)/actions", () => ({ logoutAction: async () => {} }));

function goto(pathname: string) {
  currentPath.value = pathname;
}

function linkTexts(nav: HTMLElement): (string | null)[] {
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent);
}

beforeEach(() => {
  goto("/workbench");
});

afterEach(cleanup);

describe("桌面侧栏导航", () => {
  it("五项入口依次为工作台、素材库、任务、文案、设置（AC-3）", () => {
    render(<AppNav />);
    const workspace = screen.getByRole("navigation", { name: "主导航" });
    const config = screen.getByRole("navigation", { name: "配置导航" });

    expect(linkTexts(workspace)).toEqual(["工作台", "素材库", "任务", "文案"]);
    expect(linkTexts(config)).toEqual(["设置"]);
    expect(screen.getByTestId("nav-workbench").getAttribute("href")).toBe("/workbench");
    expect(screen.getByTestId("nav-settings").getAttribute("href")).toBe("/settings");
  });

  it("只有当前项带 aria-current=page，并用 --soft 底色与强调条标出（AC-3）", () => {
    goto("/tasks");
    render(<AppNav />);

    const active = screen.getByTestId("nav-tasks");
    expect(active.getAttribute("aria-current")).toBe("page");
    expect(active.className).toContain("bg-soft");
    expect(active.className).toContain("font-semibold");

    for (const key of ["workbench", "library", "copy", "settings"]) {
      expect(screen.getByTestId(`nav-${key}`).hasAttribute("aria-current")).toBe(false);
    }
  });

  it("子路径仍归属所属入口：/tasks/new 时「任务」为当前项", () => {
    goto("/tasks/new");
    render(<AppNav />);
    expect(screen.getByTestId("nav-tasks").getAttribute("aria-current")).toBe("page");
  });

  it("没有计数时不渲染任何徽标（PRD 01 MUST 4）", () => {
    render(<AppNav />);
    expect(screen.queryByTestId("nav-count-library")).toBeNull();
    expect(screen.queryByTestId("nav-count-tasks")).toBeNull();
    expect(screen.queryByTestId("nav-count-copy")).toBeNull();
  });

  it("计数为 0 时不渲染徽标，大于 0 时渲染（PRD 01 MUST 4）", () => {
    render(<AppNav counts={{ library: 7, tasks: 0, copy: 3 }} />);
    expect(screen.queryByTestId("nav-count-tasks")).toBeNull();
    expect(screen.getByTestId("nav-count-library").textContent).toBe("7");
    expect(screen.getByTestId("nav-count-copy").textContent).toBe("3");
  });
});

describe("移动端底部标签栏", () => {
  it("五个标签，短文案依次为工作台、素材、任务、文案、设置（AC-1、AC-4）", () => {
    render(<MobileTabBar />);
    const bar = screen.getByTestId("mobile-tab-bar");
    const tabs = within(bar).getAllByRole("link");

    expect(tabs).toHaveLength(5);
    expect(linkTexts(bar)).toEqual(["工作台", "素材", "任务", "文案", "设置"]);
    for (const tab of tabs) {
      // 窄屏文案是短词，accessible name 仍取完整名称（素材 ≠ 素材库）。
      expect(tab.getAttribute("aria-label")).toBe(
        { 工作台: "工作台", 素材: "素材库", 任务: "任务", 文案: "文案", 设置: "设置" }[
          tab.textContent?.trim() ?? ""
        ],
      );
      // 触控目标：每项至少 60px 高、均分宽度（§2.2、AC-4）。
      expect(tab.className).toContain("min-h-[60px]");
      expect(tab.className).toContain("flex-1");
    }
  });

  it("当前标签带 aria-current=page（AC-3）", () => {
    goto("/library");
    render(<MobileTabBar />);

    expect(screen.getByTestId("mobile-nav-library").getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("mobile-nav-workbench").hasAttribute("aria-current")).toBe(false);
  });

  it("没有计数或计数为 0 时不渲染徽标（PRD 01 MUST 4）", () => {
    render(<MobileTabBar counts={{ tasks: 0 }} />);
    expect(screen.queryByTestId("mobile-nav-count-tasks")).toBeNull();
  });
});

describe("顶栏", () => {
  it("标题与副标题取当前入口（§2.2）", () => {
    render(<TopBar />);
    expect(screen.getByText("工作台")).toBeDefined();
    expect(screen.getByText("今日图片任务")).toBeDefined();
  });

  it("主操作是「新建任务」，进向导且不预选用途（PRD 01 MUST 5）", () => {
    render(<TopBar />);
    expect(screen.getByRole("link", { name: "新建任务" }).getAttribute("href")).toBe("/tasks/new");
  });

  it("设置页没有主操作（配置段不带新建任务）", () => {
    goto("/settings");
    render(<TopBar />);
    expect(screen.queryByRole("link", { name: "新建任务" })).toBeNull();
  });

  it("<720px 侧栏不可见，顶栏保留退出登录入口", () => {
    render(<TopBar />);
    const logout = screen.getByTestId("topbar-logout");
    expect(logout.textContent).toBe("退出登录");
    expect(logout.closest("form")?.className).toContain("min-[720px]:hidden");
  });
});
