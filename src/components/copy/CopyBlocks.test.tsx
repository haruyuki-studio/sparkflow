// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import type { CopyBlock } from "@/modules/copy/text";
import { CopyBlocks } from "./CopyBlocks";

/**
 * 四块文案与复制按钮（docs/prd/06 MUST 3、MUST 6、AC-06-1、AC-06-4、AC-06-7、AC-F07-4）。
 *
 * 断言的是复制出去的那串字本身：写入剪贴板的内容必须与卡片上显示的一致，
 * 「复制全部」还必须按四块顺序、段间一个空行拼起来 —— 页面显示和剪贴板不能各写一套。
 * 风险提示一块内含三节（主图 / 详情图 / 锁定 SKU 规格图），一节一行带小标题。
 */
const RISK_SECTIONS = [
  { key: "main" as const, label: "主图风险", text: "同一张主图只放一个规格。" },
  { key: "detail" as const, label: "详情图风险", text: "尺寸与颜色可能有合理误差。" },
  { key: "sku" as const, label: "锁定 SKU 规格图风险", text: "规格图锁定后不随活动变化。" },
];

const RISK_TEXT = RISK_SECTIONS.map((section) => `${section.label}：${section.text}`).join("\n");

const BLOCKS: CopyBlock[] = [
  { key: "productNames", label: "商品名", rule: "两个备选", text: "云纹桌布\n奶油云纹布" },
  { key: "materialName", label: "材质名", rule: "三个字", text: "仿棉麻" },
  { key: "marketing", label: "营销文案", rule: "日常版 + 活动版", text: "安静耐看。\n限时开抢。" },
  {
    key: "riskNote",
    label: "风险提示",
    rule: "三节各一句",
    text: RISK_TEXT,
    sections: RISK_SECTIONS,
  },
];

const ALL_TEXT = BLOCKS.map((block) => block.text).join("\n\n");

const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});

function setClipboard(value: { writeText: typeof writeText } | undefined): void {
  Object.defineProperty(globalThis.navigator, "clipboard", { value, configurable: true });
}

function renderBlocks(): void {
  render(
    <ToastProvider>
      <CopyBlocks blocks={BLOCKS} allText={ALL_TEXT} />
    </ToastProvider>,
  );
}

async function click(testId: string): Promise<void> {
  await act(async () => {
    screen.getByTestId(testId).click();
  });
}

beforeEach(() => {
  writeText.mockClear();
  setClipboard({ writeText });
});

afterEach(() => {
  cleanup();
  setClipboard(undefined);
});

describe("四块文案与复制", () => {
  it("四块按商品名、材质名、营销文案、风险提示的顺序显示（AC-06-1）", () => {
    renderBlocks();

    expect(screen.getByTestId("copy-block-productNames").textContent).toContain("云纹桌布");
    expect(screen.getByTestId("copy-block-materialName").textContent).toContain("仿棉麻");
    expect(screen.getByTestId("copy-block-marketing").textContent).toContain("限时开抢。");
    expect(screen.getByTestId("copy-block-riskNote").textContent).toContain("同一张主图只放一个规格。");
  });

  it("风险提示三节各占一行、带小标题，单块复制的内容与显示逐字一致（AC-F07-4）", async () => {
    renderBlocks();

    for (const section of RISK_SECTIONS) {
      expect(screen.getByTestId(`copy-block-section-${section.key}`).textContent).toBe(
        `${section.label}：${section.text}`,
      );
    }

    await click("copy-block-button-riskNote");

    expect(writeText).toHaveBeenCalledWith(RISK_TEXT);
  });

  it("单块复制写入的是这一块的原文（AC-06-4）", async () => {
    renderBlocks();

    await click("copy-block-button-materialName");

    expect(writeText).toHaveBeenCalledWith("仿棉麻");
  });

  it("复制全部写入四段文本，段间一个空行，与页面显示逐字一致（AC-06-4）", async () => {
    renderBlocks();

    await click("copy-all-button");

    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0];
    expect(copied).toBe(ALL_TEXT);
    // 与卡片上真正渲染出来的文字逐字一致，不是另一份手写的拼接：
    // 带小节的块按「一节一行」读，其余块读它们那一段。
    const shown = BLOCKS.map((block) => {
      if (!block.sections) return screen.getByTestId(`copy-block-text-${block.key}`).textContent;

      return block.sections
        .map((section) => screen.getByTestId(`copy-block-section-${section.key}`).textContent)
        .join("\n");
    }).join("\n\n");
    expect(copied).toBe(shown);
    // 风险三节不空行，所以按空行切仍是四段。
    expect(copied.split("\n\n")).toHaveLength(4);
  });

  it("复制成功后给一句正向提示（AC-06-4）", async () => {
    renderBlocks();

    await click("copy-all-button");

    expect(screen.getByTestId("toast").textContent).toContain("全部文案已复制");
  });

  it("浏览器不支持自动复制时说清怎么办，不静默失败（AC-06-7）", async () => {
    setClipboard(undefined);
    renderBlocks();

    await click("copy-all-button");

    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByTestId("toast").textContent).toContain("请手动选中文本复制");
  });

  it("剪贴板写入被拒绝时也给出原因（AC-06-7）", async () => {
    setClipboard({ writeText: vi.fn(async () => Promise.reject(new Error("剪贴板不可写"))) });
    renderBlocks();

    await click("copy-block-button-riskNote");

    expect(screen.getByTestId("toast").textContent).toContain("剪贴板不可写");
  });
});
