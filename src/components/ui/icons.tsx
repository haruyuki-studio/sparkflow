import type { ReactNode } from "react";

/**
 * 页面内图标（`docs/design/workbench.md` §6.3）：24 视框、1.7 描边、`aria-hidden`。
 *
 * 图标只是视觉辅助：含义一律由旁边的文字或调用方的 `aria-label` 表达，
 * 所以这里全部 `aria-hidden="true"`，不让读屏念出图形名（§9.3）。
 * 路径逐字取自原型 `prototype.html` 的 symbol，改形状要同步原型。
 */
export type IconName =
  | "search"
  | "check"
  | "back"
  | "play"
  | "layers"
  | "eraser"
  | "repeat"
  | "scene";

const ICON_PATHS: Record<IconName, ReactNode> = {
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  check: <path d="M5 12.5l4.6 4.6L19 6.5" />,
  back: <path d="M15 5l-7 7 7 7" />,
  play: <path d="M8 5.5l11 6.5-11 6.5z" />,
  layers: (
    <>
      <path d="M12 3.5l8.5 4.5-8.5 4.5L3.5 8z" />
      <path d="M3.5 12.5L12 17l8.5-4.5" />
    </>
  ),
  eraser: (
    <>
      <path d="M4.5 16l8-8 6 6-4.5 4.5H8z" />
      <path d="M15 20h5" />
    </>
  ),
  repeat: (
    <>
      <path d="M4 9.5A4.5 4.5 0 0 1 8.5 5H19" />
      <path d="M15.5 8.5L19 5l-3.5-3.5" transform="translate(0 5)" />
      <path d="M20 14.5A4.5 4.5 0 0 1 15.5 19H5" />
      <path d="M8.5 15.5L5 19l3.5 3.5" transform="translate(0 -5)" />
    </>
  ),
  scene: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.4" />
      <path d="M3 16l5.5-5.5 4.5 4.5" />
      <path d="M14 14l2.5-2.5L21 16" />
      <circle cx="8" cy="9.5" r="1.3" />
    </>
  ),
};

export interface IconProps {
  name: IconName;
  className?: string;
}

export function Icon({ name, className }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ?? "h-[18px] w-[18px] shrink-0"}
    >
      {ICON_PATHS[name]}
    </svg>
  );
}
