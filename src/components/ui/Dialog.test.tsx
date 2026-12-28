// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./Dialog";

/**
 * 共用弹窗的语义契约（`docs/design/components.md` §5、`docs/design/workbench.md` §9.3）。
 *
 * 这里锁的是「五个业务弹窗共用的那一层」：角色与无障碍名称、Escape 与遮罩关闭。
 * 焦点落主按钮、Tab 在面板里循环、关闭后焦点回到触发元素这三件要按真实布局算尺寸，
 * jsdom 里所有元素的 `getClientRects()` 都是空的，所以放在浏览器里验
 * （`tests/e2e/a11y.spec.ts` 的「弹窗焦点」用例）。
 */

afterEach(cleanup);

function renderDialog(onClose = vi.fn()): ReturnType<typeof vi.fn> {
  render(
    <Dialog title="重置演示数据？" onClose={onClose} width="md">
      <p>会把演示数据恢复成初始样子。</p>
      <button type="button">取消</button>
      <button type="button" data-dialog-primary>
        确认重置
      </button>
    </Dialog>,
  );
  return onClose;
}

describe("共用弹窗", () => {
  it("面板是 aria-modal 的 dialog，名称由标题 h2 提供", () => {
    renderDialog();
    const dialog = screen.getByTestId("dialog");

    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");

    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy, "必须有 aria-labelledby，不能只靠视觉标题").toBeTruthy();
    const heading = document.getElementById(labelledBy ?? "");
    expect(heading?.tagName).toBe("H2");
    expect(heading?.textContent).toBe("重置演示数据？");
  });

  it("Escape 关闭，其他按键不关闭", () => {
    const onClose = renderDialog();

    fireEvent.keyDown(document, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点遮罩关闭，点面板内部不关闭", () => {
    const onClose = renderDialog();
    const dialog = screen.getByTestId("dialog");
    const overlay = dialog.parentElement;
    expect(overlay).not.toBeNull();

    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(overlay!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
