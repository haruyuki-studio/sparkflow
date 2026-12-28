/**
 * 把一段文字写进系统剪贴板（docs/prd/06 MUST 3：复制的是原文）。
 *
 * 浏览器里用 `navigator.clipboard`；不可用时给一句可读原因，
 * 让界面提示手动选中复制，而不是按了没反应。
 */
export async function copyTextToClipboard(text: string): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard;
  if (!clipboard) throw new Error("当前浏览器不支持自动复制，请手动选中文本复制");

  await clipboard.writeText(text);
}
