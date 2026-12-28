"use client";

/**
 * 设置页第一块：外观（docs/prd/07-settings.md「页面结构」第 1 项、AC-07-7）。
 *
 * 每个选项是 40 高的三色色条（`--bg` / `--panel` / `--accent-strong`）加名称与说明，
 * `aria-pressed` 表示当前选中。三色条里只有强调色那一格随主题变：前两色三套主题一致，
 * 所以色条本身就能看出「只换强调色」。
 *
 * 选中态不能只靠颜色：选项文本里额外写「当前」，色弱与读屏都能分清。
 */
import { useSyncExternalStore } from "react";

import { Panel } from "@/components/ui/Panel";

import {
  applyTheme,
  readStoredTheme,
  serverTheme,
  storeTheme,
  subscribeTheme,
  THEME_OPTIONS,
  type ThemeName,
} from "./theme";

export function AppearanceSection() {
  // 主题存在浏览器里：用 `useSyncExternalStore` 读，服务端按朱砂画、浏览器读到值后纠正，
  // 既不在 effect 里 setState，也不会报水合不一致。
  const theme = useSyncExternalStore(subscribeTheme, readStoredTheme, serverTheme);

  function choose(next: ThemeName) {
    applyTheme(next);
    storeTheme(next);
  }

  return (
    <Panel title="外观" description="界面配色，成品图不受影响">
      <div className="grid gap-2.5 min-[720px]:grid-cols-3">
        {THEME_OPTIONS.map((option) => {
          const pressed = theme === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={pressed}
              data-testid={`theme-option-${option.value}`}
              onClick={() => choose(option.value)}
              className={[
                "w-full rounded-md border p-3 text-left transition-colors",
                pressed
                  ? "border-accent-strong bg-accent-soft"
                  : "border-line bg-panel hover:border-line-strong hover:bg-soft",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className="flex h-10 overflow-hidden rounded-sm border border-line"
              >
                <span className="w-1/3 bg-bg" />
                <span className="w-1/3 bg-panel" />
                <span className="w-1/3" data-swatch={option.value} />
              </span>
              <span className="mt-2.5 flex items-center justify-between gap-2">
                <span className="text-label font-semibold text-ink">{option.label}</span>
                {pressed ? (
                  <span className="text-caption font-semibold text-accent-strong">当前</span>
                ) : null}
              </span>
              <span className="mt-0.5 block text-caption text-ink-tertiary">
                {option.description}
              </span>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}
