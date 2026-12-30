import { describe, expect, it } from "vitest";
import { isAppError, type AppError } from "@/lib/errors";
import type { ChatMessage, CopyClient, CopyDraft } from "@/modules/gateway/copy";
import { generateDraft } from "./generate";

/**
 * 一次文案生成回合（docs/prd/06 MUST 2、MUST 6、AC-06-1、AC-06-3、AC-06-7）。
 *
 * 用例里的「模型」是一个按顺序吐回复的假客户端：第几次调用返回什么，写在用例里，
 * 这样才能断言「首轮不合规时确实又问了一次」「两次都不合规时不再硬凑一份文案」。
 */
const VALID: CopyDraft = {
  productNames: ["云纹桌布", "奶油云纹布"],
  materialName: "仿棉麻",
  marketingDaily: "云纹落在桌面上，安静又耐看。",
  marketingPromo: "限时活动开抢，先到先得。",
  riskNotes: {
    main: "同一张主图只放一个规格。",
    detail: "尺寸与颜色可能与实物存在合理误差。",
    sku: "锁定 SKU 规格图不随活动变化。",
  },
};

const MESSAGES: ChatMessage[] = [
  { role: "system", content: "写文案" },
  { role: "user", content: "任务：云纹桌布" },
];

interface FakeClient extends CopyClient {
  /** 每次调用收到的消息，用来看第二轮带没带上上一版与问题清单。 */
  readonly calls: ChatMessage[][];
}

/** 假客户端：按入参顺序逐次返回；返回 `Error` 就当上游抛了这个异常。 */
function clientOf(...replies: Array<string | Error>): FakeClient {
  const calls: ChatMessage[][] = [];
  return {
    calls,
    async complete(messages) {
      const index = calls.length;
      calls.push(messages);
      const reply = replies[index];
      if (reply === undefined) throw new Error(`第 ${index + 1} 次调用没有准备回复`);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

/** 失败用例共用：拿到的必须是 `AppError`，否则原样抛出去（不然断言会掩盖错因）。 */
async function failureOf(run: () => Promise<unknown>): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    if (!isAppError(error)) throw error;
    return error;
  }
  throw new Error("期望生成失败，但生成成功了");
}

describe("生成四块文案", () => {
  it("首轮就合规时只问一次，四块原样入库（AC-06-1）", async () => {
    const client = clientOf(JSON.stringify(VALID));

    const { draft, notes } = await generateDraft(client, MESSAGES);

    expect(draft).toEqual(VALID);
    expect(notes).toEqual([]);
    expect(client.calls).toHaveLength(1);
  });

  it("商品名超字数时按规则截短，不再多问一次（AC-06-1）", async () => {
    const client = clientOf(JSON.stringify({ ...VALID, productNames: ["云纹桌布加长版", "奶油云纹布"] }));

    const { draft, notes } = await generateDraft(client, MESSAGES);

    expect(draft.productNames).toEqual(["云纹桌布", "奶油云纹布"]);
    expect(notes).toHaveLength(1);
    expect(client.calls).toHaveLength(1);
  });

  it("活动版缺限时卖点时带上问题清单重生成一次，第二轮合规即通过（AC-06-3）", async () => {
    const client = clientOf(
      JSON.stringify({ ...VALID, marketingPromo: "云纹桌布新品上架。" }),
      JSON.stringify(VALID),
    );

    const { draft } = await generateDraft(client, MESSAGES);

    expect(draft.marketingPromo).toBe("限时活动开抢，先到先得。");
    expect(client.calls).toHaveLength(2);
    // 第二轮把上一版与没过的规则一起带上，模型才知道该改哪一条。
    const second = client.calls[1];
    expect(second.at(-2)).toEqual({ role: "assistant", content: expect.stringContaining("云纹桌布新品上架。") });
    expect(second.at(-1)?.content).toContain("活动版要带限时卖点");
  });

  it("两轮都不合规时按失败交出去，不留半份文案（AC-06-7）", async () => {
    const missingPromo = JSON.stringify({ ...VALID, marketingPromo: "云纹桌布新品上架。" });
    const client = clientOf(missingPromo, missingPromo);

    const error = await failureOf(() => generateDraft(client, MESSAGES));

    expect(error.code).toBe("UPSTREAM_FAILED");
    expect(error.message).toContain("文案不合规");
    expect(error.message).toContain("活动版要带限时卖点");
    expect(error.details).toMatchObject({ code: "COPY_DRAFT_INVALID" });
    expect(client.calls).toHaveLength(2);
  });

  it("两轮材质名都命中禁用字时改用备选，并记一条说明（AC-06-2）", async () => {
    const banned = JSON.stringify({ ...VALID, materialName: "真皮革" });
    const client = clientOf(banned, banned);

    const { draft, notes } = await generateDraft(client, MESSAGES);

    expect(draft.materialName).toBe("复合布");
    expect(notes.some((note) => note.includes("改用备选"))).toBe(true);
  });

  it("模型回来一段不是 JSON 的话时给可读原因，不是 500（AC-06-7）", async () => {
    const client = clientOf("这是云纹桌布的文案：云纹桌布、仿棉麻……");

    const error = await failureOf(() => generateDraft(client, MESSAGES));

    expect(error.code).toBe("UPSTREAM_FAILED");
    // 文案网关解析失败的中文原因原样交给界面，界面才有话可说。
    expect(error.message).toContain("文案");
    expect(error.message).not.toContain("INTERNAL");
  });

  it("上游解析出的缺字段问题也归到 502，带上子码（AC-06-7）", async () => {
    const client = clientOf(JSON.stringify({ productNames: ["云纹桌布"] }));

    const error = await failureOf(() => generateDraft(client, MESSAGES));

    expect(error.code).toBe("UPSTREAM_FAILED");
    expect((error.details as { code?: string } | undefined)?.code).toBeDefined();
  });

  it("模型漏掉某一节风险提示时点名缺哪一节，不硬凑（AC-F07-3）", async () => {
    const riskNotes = { main: VALID.riskNotes.main, detail: VALID.riskNotes.detail };
    const client = clientOf(JSON.stringify({ ...VALID, riskNotes }));

    const error = await failureOf(() => generateDraft(client, MESSAGES));

    expect(error.code).toBe("UPSTREAM_FAILED");
    expect(error.message).toContain("riskNotes.sku");
  });
});
