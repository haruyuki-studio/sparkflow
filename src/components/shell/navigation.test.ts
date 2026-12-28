import { describe, expect, it } from "vitest";
import { NAV_GROUPS, NAV_ITEMS, findNavItem, isNavActive, shouldShowBadge } from "./navigation";

/**
 * 顶层导航登记表（docs/design/workbench.md §2.2、§7、MKACG-1068 AC-3）。
 *
 * 五项入口与顺序、分段、计数徽标的绑定关系都锁在这里；
 * 真正的键盘顺序、当前项高亮与断点排版由 `tests/e2e/nav.spec.ts` 在浏览器里断言。
 */
describe("顶层导航登记表", () => {
  it("恰好五个入口，顺序为工作台、素材库、任务、文案、设置（AC-3）", () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      "工作台",
      "素材库",
      "任务",
      "文案",
      "设置",
    ]);
  });

  it("五个入口指向五个互不相同的路由，首页是 /workbench", () => {
    const hrefs = NAV_ITEMS.map((item) => item.href);
    expect(hrefs).toEqual(["/workbench", "/library", "/tasks", "/copy", "/settings"]);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("分两段：工作区四个入口、配置一段（设置）", () => {
    expect(NAV_GROUPS.map((group) => group.label)).toEqual(["工作区", "配置"]);
    expect(NAV_ITEMS.filter((item) => item.group === "workspace")).toHaveLength(4);
    expect(NAV_ITEMS.filter((item) => item.group === "config").map((item) => item.key)).toEqual([
      "settings",
    ]);
  });

  it("计数徽标只为素材库、任务、文案留位置（PRD 01 MUST 4）", () => {
    const badges = Object.fromEntries(NAV_ITEMS.map((item) => [item.key, item.badge]));
    expect(badges).toEqual({
      workbench: null,
      library: "library",
      tasks: "tasks",
      copy: "copy",
      settings: null,
    });
  });

  it("主操作「新建任务」只出现在前四个入口，设置页没有（PRD 01 MUST 5）", () => {
    expect(NAV_ITEMS.filter((item) => item.mainAction).map((item) => item.key)).toEqual([
      "workbench",
      "library",
      "tasks",
      "copy",
    ]);
  });

  it("移动端标签栏用短文案，「素材库」缩成「素材」", () => {
    expect(NAV_ITEMS.map((item) => item.shortLabel)).toEqual([
      "工作台",
      "素材",
      "任务",
      "文案",
      "设置",
    ]);
  });

  it("当前项按路径判定：命中自身与子路径，前缀相同不算", () => {
    expect(isNavActive("/workbench", "/workbench")).toBe(true);
    expect(isNavActive("/tasks", "/tasks/new")).toBe(true);
    expect(isNavActive("/tasks", "/tasks")).toBe(true);
    expect(isNavActive("/tasks", "/tasksx")).toBe(false);
    expect(isNavActive("/library", "/workbench")).toBe(false);
    // 根路径不是导航项，只匹配自己，子路径不能落回任何一项。
    expect(isNavActive("/", "/workbench")).toBe(false);
  });

  it("顶栏标题取当前入口：向导与详情页仍归属所属入口", () => {
    expect(findNavItem("/workbench")?.label).toBe("工作台");
    expect(findNavItem("/tasks/new")?.label).toBe("任务");
    expect(findNavItem("/tasks/abc")?.label).toBe("任务");
    expect(findNavItem("/login")).toBeNull();
  });

  it("计数为 0 或没有计数时不渲染徽标", () => {
    expect(shouldShowBadge(0)).toBe(false);
    expect(shouldShowBadge(undefined)).toBe(false);
    expect(shouldShowBadge(null)).toBe(false);
    expect(shouldShowBadge(7)).toBe(true);
  });
});
