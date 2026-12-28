/**
 * 文案页与「生成文案」按钮的固定文案（docs/prd/06-copy.md「页面结构」）。
 *
 * 文案页是 MKACG-1077 的页面，文案模块（MKACG-1075）只提供生成与四块文案的能力，
 * 本节点不改那个模块，所以页面自己的措辞放在这一层，页面与按钮读同一份，不各写一遍。
 */
export const COPY_PAGE_COPY = {
  title: "文案",
  empty: "还没有成品，完成一个任务后这里会出现配套文案",
  viewTask: "查看任务",
  generate: "生成文案",
  regenerate: "重新生成",
  generating: "文案生成中…",
  failedFallback: "文案没有生成出来",
  failedNextStep: "确认模型网关配置后点「重新生成」。",
} as const;
