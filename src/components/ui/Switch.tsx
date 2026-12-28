"use client";

/**
 * 开关（`docs/design/workbench.md` §6.2、§9.3 触控）：`role="switch"` + `aria-checked`，
 * 轨道 42×24 胶囊、滑块 18px，关为 line-strong，开为 accent-strong。
 *
 * 命中区与视觉分离：按钮本身在窄屏撑满 44×44（§9.1「开关撑满 44px 高」），
 * 里面那颗 42×24 的轨道才是看得见的部分，≥720px 命中区回落到 38px 高。
 * 从设置页抽出来共用：设置页的通用规则开关与向导第 2 步的「多图统一光影」是同一个控件，
 * 两处各写一份就会有一处漏掉 `aria-checked`（§9.3）。
 */
export interface SwitchProps {
  checked: boolean;
  disabled?: boolean;
  /** 读屏名称：开关旁边若有可见文字，这里仍要写全，图标与形状不是唯一信号。 */
  label: string;
  onChange: (next: boolean) => void;
}

export function Switch({ checked, disabled = false, label, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={[
        "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center transition-colors min-[720px]:min-h-[38px]",
        disabled ? "opacity-50" : "",
      ]
        .join(" ")
        .trim()}
    >
      <span
        aria-hidden="true"
        className={[
          "inline-flex h-6 w-11 items-center rounded-full transition-colors",
          checked ? "bg-accent-strong" : "bg-line-strong",
        ]
          .join(" ")
          .trim()}
      >
        <span
          className={[
            "inline-block h-5 w-5 rounded-full bg-panel transition-transform",
            checked ? "translate-x-5" : "translate-x-0.5",
          ]
            .join(" ")
            .trim()}
        />
      </span>
    </button>
  );
}
