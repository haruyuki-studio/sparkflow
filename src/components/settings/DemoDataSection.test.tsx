// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DemoDataSection } from "./DemoDataSection";

/**
 * 设置页「演示数据」重置（MKACG-1078 AC-1、docs/prd/07-settings.md SHOULD）。
 *
 * 重置是不可撤销的破坏性操作：必须先二次确认、确认文案写清会删掉什么，
 * 取消时一个请求都不发，确认后由服务端删除并回报删了多少。
 */
const mocks = vi.hoisted(() => ({
  resetDemoData: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/app/(app)/settings/actions", () => ({ resetDemoData: mocks.resetDemoData }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

beforeEach(() => {
  mocks.resetDemoData.mockReset();
  mocks.refresh.mockReset();
});

afterEach(() => {
  cleanup();
});

function openDialog() {
  render(<DemoDataSection />);
  act(() => screen.getByTestId("demo-reset").click());
  return screen.getByRole("dialog");
}

describe("DemoDataSection", () => {
  it("点重置先弹二次确认，确认文案写清会删掉什么、保留什么", () => {
    const dialog = openDialog();

    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain("重置演示数据？");
    for (const word of ["素材", "任务", "成品图", "文案", "无法恢复"]) {
      expect(dialog.textContent, `确认文案缺少「${word}」`).toContain(word);
    }
    expect(dialog.textContent).toContain("网关");
    expect(dialog.textContent).toContain("默认参数");
    expect(mocks.resetDemoData).not.toHaveBeenCalled();
  });

  it("取消不发请求，弹窗关掉", () => {
    openDialog();

    act(() => screen.getByRole("button", { name: "取消" }).click());

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.resetDemoData).not.toHaveBeenCalled();
  });

  it("确认后调用重置，并回报删掉的任务与素材数量", async () => {
    mocks.resetDemoData.mockResolvedValue({ ok: true, tasks: 3, assets: 7 });
    openDialog();

    await act(async () => screen.getByTestId("demo-reset-confirm").click());

    expect(await screen.findByTestId("demo-reset-result")).toBeTruthy();
    expect(mocks.resetDemoData).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("demo-reset-result").textContent).toContain("删除 3 个任务、7 个素材");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("重置失败时把服务端给的原因留在弹窗里，弹窗不关、重试按钮还能点", async () => {
    mocks.resetDemoData.mockResolvedValue({
      ok: false,
      message: "登录状态已失效，请重新登录后再重置",
    });
    openDialog();

    await act(async () => screen.getByTestId("demo-reset-confirm").click());

    const error = await screen.findByTestId("demo-reset-error");
    expect(error.textContent).toContain("登录状态已失效");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("demo-reset-confirm").hasAttribute("disabled")).toBe(false);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("请求本身失败时只说一句人话，不把框架报错塞给用户", async () => {
    mocks.resetDemoData.mockRejectedValue(new Error("An unexpected response was received from the server."));
    openDialog();

    await act(async () => screen.getByTestId("demo-reset-confirm").click());

    const error = await screen.findByTestId("demo-reset-error");
    expect(error.textContent).toBe("重置失败，请再试一次。");
    expect(error.textContent).not.toContain("unexpected response");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
