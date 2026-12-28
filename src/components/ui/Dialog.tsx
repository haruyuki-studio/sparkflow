"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import { DIALOG_TITLE_CLASS, OVERLAY_CLASS, dialogClass, type DialogWidth } from "./styles";

/**
 * 弹窗的统一外壳（`docs/design/workbench.md` §9.3、`docs/design/components.md` §5）。
 *
 * 下面这几件事只在这里做，五个弹窗不再各写一份：`aria-labelledby` 指向标题、
 * 打开时焦点落第一个主按钮（没有主按钮就落第一个可聚焦控件）、Tab 在面板里循环、
 * Escape 与点遮罩关闭、关闭后焦点回到打开它的那个元素。
 * 调用方只管排内容，主按钮上加 `data-dialog-primary` 决定初始焦点。
 */
export interface DialogProps {
  /** 弹窗标题，渲染成面板顶部唯一的 h2，并作为 `aria-labelledby` 的目标。 */
  title: ReactNode;
  onClose: () => void;
  width?: DialogWidth;
  /** 面板内额外的一行 class（极少用）。 */
  className?: string;
  children: ReactNode;
}

/** 面板里所有可聚焦元素；Tab 循环与初始焦点都按它算。 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function focusableIn(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => !element.hasAttribute("hidden") && element.getClientRects().length > 0,
  );
}

export function Dialog({ title, onClose, width = "lg", className, children }: DialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  // 打开：记住触发元素，焦点落到主按钮；关闭：把焦点还回去（§9.3 键盘）。
  useEffect(() => {
    const panel = panelRef.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target =
      panel?.querySelector<HTMLElement>("[data-dialog-primary]") ??
      (panel ? focusableIn(panel)[0] : undefined);
    (target ?? panel)?.focus();

    return () => {
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      if (!panel) return;
      const items = focusableIn(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (active === first || !panel.contains(active as Node | null))) {
        event.preventDefault();
        last.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className={OVERLAY_CLASS} role="presentation" onClick={onClose}>
      <div
        ref={panelRef}
        className={dialogClass({ width, className })}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={titleId} className={DIALOG_TITLE_CLASS}>
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
