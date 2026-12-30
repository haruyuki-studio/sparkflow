import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";

import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import {
  COPY_RISK_KEYS,
  COPY_RISK_SECTIONS,
  type ChatMessage,
  type CopyClient,
} from "@/modules/gateway/copy";
import {
  enqueueCopyDoc,
  generateCopyDoc,
  generateCopyDocIfEnabled,
  listCopyDocEntries,
  saveCopyDoc,
} from "@/modules/copy/service";
import { findCopyDocRecord, findCopyJobRecord } from "@/modules/copy/repo";
import { copyJobStore } from "@/modules/copy/store";
import { createCopyWorker } from "@/modules/copy/worker";
import { patchSettings } from "@/modules/setting/service";

/**
 * 配套文案的集成测试（docs/prd/06-copy.md MUST 1、MUST 4、MUST 5、MUST 6）。
 *
 * 这一层要真读一次任务表、文案表与队列表：清单只列已完成的任务、入队后由 worker 生成、
 * 不合规的输出不能留半份文案 —— 纯函数单测（`src/modules/copy/*.test.ts`）碰不到这些。
 *
 * 模型输出用注入的假客户端（`generateCopyDoc` 的 `client` 选项）：断言的是
 * 「拿到什么输出就落什么」与失败处置，不是网关本身（那是 gateway 模块的测试）。
 */
const SUFFIX = "文案服务集成";

/** 一份四块全部合规的输出：两个商品名四字 + 五字、材质名三字、活动版带限时卖点。 */
const GOOD_DRAFT = {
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

/** 风险提示一块的原文：三节各一行、行首是小标题，与 `copyBlockText` 的拼法一致。 */
const RISK_TEXT = COPY_RISK_KEYS.map(
  (key) => `${COPY_RISK_SECTIONS[key].label}：${GOOD_DRAFT.riskNotes[key]}`,
).join("\n");

/** 材质名命中禁用字、商品名一个三字一个两字：修正救不回来，必须整体失败。 */
const BAD_DRAFT = {
  productNames: ["桌布", "布"],
  materialName: "真皮革",
  marketingDaily: "云纹落在桌面上。",
  marketingPromo: "活动进行中。",
  riskNotes: {
    main: "同一张主图只放一个规格。",
    detail: "尺寸与颜色可能有合理误差。",
    sku: "规格图锁定后不随活动变化。",
  },
};

interface FakeClient extends CopyClient {
  calls: ChatMessage[][];
}

function fakeClient(payload: unknown): FakeClient {
  const calls: ChatMessage[][] = [];
  return {
    calls,
    async complete(messages: ChatMessage[]) {
      calls.push(messages);
      return JSON.stringify(payload);
    },
  };
}

/** 照 `startCopyWorker` 的做法跑一轮队列：认领一条任务，用它自己的生成器产出文案。 */
async function runQueueOnce(client: CopyClient) {
  const worker = createCopyWorker({
    store: copyJobStore,
    generate: (taskId) => generateCopyDoc(taskId, { client }),
  });
  return worker.runOnce();
}

async function clearData(): Promise<void> {
  // 文案与队列对任务都是 Cascade，删任务就把它们一起带走了。
  await getDb().task.deleteMany({ where: { title: { contains: SUFFIX } } });
}

async function makeTask(
  tag: string,
  overrides: {
    status?: string;
    purpose?: string;
    ratio?: string;
    material?: string;
    outputSize?: string;
    sceneStyle?: string;
    updatedAt?: Date;
  } = {},
): Promise<string> {
  const task = await getDb().task.create({
    data: {
      title: `任务 ${SUFFIX} ${tag}`,
      purpose: overrides.purpose ?? "compose",
      status: overrides.status ?? "done",
      ratio: overrides.ratio ?? "4:3",
      material: overrides.material ?? "TPU",
      outputSize: overrides.outputSize ?? "8K",
      sceneStyle: overrides.sceneStyle ?? null,
      ...(overrides.updatedAt ? { updatedAt: overrides.updatedAt } : {}),
    },
    select: { id: true },
  });
  return task.id;
}

async function putCopyDoc(taskId: string, materialName = "仿棉麻"): Promise<void> {
  await getDb().copyDoc.create({
    data: {
      taskId,
      productNames: GOOD_DRAFT.productNames,
      materialName,
      marketingDaily: GOOD_DRAFT.marketingDaily,
      marketingPromo: GOOD_DRAFT.marketingPromo,
      riskMain: GOOD_DRAFT.riskNotes.main,
      riskDetail: GOOD_DRAFT.riskNotes.detail,
      riskSku: GOOD_DRAFT.riskNotes.sku,
    },
  });
}

beforeAll(clearData);
afterAll(clearData);
afterEach(async () => {
  await clearData();
  await patchSettings({ autoCopy: true });
});

describe("配套文案（集成）", () => {
  test("清单只列已完成且已有文案的任务，参数按固定顺序给出（MUST 4）", async () => {
    const withDoc = await makeTask("done-with-doc");
    const doneNoDoc = await makeTask("done-no-doc");
    const reviewing = await makeTask("review-with-doc", { status: "review" });
    await putCopyDoc(withDoc);
    await putCopyDoc(reviewing);

    const entries = await listCopyDocEntries();
    const mine = entries.filter((entry) => [withDoc, doneNoDoc, reviewing].includes(entry.taskId));

    // 没文案也没排队的已完成任务不进清单，有文案但没完成的任务也不进。
    expect(mine.map((entry) => entry.taskId)).toEqual([withDoc]);
    expect(mine[0].params).toEqual(["比例 4:3", "材质 TPU", "尺寸 8K"]);
    expect(mine[0].thumbnailUrl).toBeNull();
    expect(mine[0].job).toBeNull();
    expect(mine[0].blocks.map((block) => block.key)).toEqual([
      "productNames",
      "materialName",
      "marketing",
      "riskNote",
    ]);
  });

  test("清单按任务更新时间倒序，与任务列表顺序一致（SHOULD）", async () => {
    const older = await makeTask("order-older", { updatedAt: new Date("2026-01-01T00:00:00Z") });
    const newer = await makeTask("order-newer", { updatedAt: new Date("2026-02-01T00:00:00Z") });
    await putCopyDoc(older);
    await putCopyDoc(newer);

    const entries = await listCopyDocEntries();
    const order = entries
      .map((entry) => entry.taskId)
      .filter((taskId) => taskId === older || taskId === newer);

    expect(order).toEqual([newer, older]);
  });

  test("排队中的任务也进清单，此时没有半份文案（MUST 6）", async () => {
    const taskId = await makeTask("queued");

    const job = await enqueueCopyDoc(taskId);

    expect(job).toEqual({ status: "pending", message: null });
    const entry = (await listCopyDocEntries()).find((item) => item.taskId === taskId);
    expect(entry?.doc).toBeNull();
    expect(entry?.job?.status).toBe("pending");
    expect(entry?.blocks).toEqual([]);
    expect(entry?.allText).toBe("");
  });

  test("同一任务重复入队只排一条，不重复消耗模型（MUST 5）", async () => {
    const taskId = await makeTask("enqueue-twice");

    await enqueueCopyDoc(taskId);
    await enqueueCopyDoc(taskId);

    expect(await getDb().copyJob.count({ where: { taskId } })).toBe(1);
  });

  test("上一次失败后再点一次会重置回 pending，不新建第二条（MUST 5）", async () => {
    const taskId = await makeTask("enqueue-after-failure");
    await enqueueCopyDoc(taskId);
    // 先让它真的失败一次：记录停在 failed，界面上看得到原因。
    await runQueueOnce(fakeClient(BAD_DRAFT));
    expect((await findCopyJobRecord(taskId))?.status).toBe("failed");

    const job = await enqueueCopyDoc(taskId);

    expect(job).toEqual({ status: "pending", message: null });
    expect(await getDb().copyJob.count({ where: { taskId } })).toBe(1);
    // 重置的那一条不该留着上一次的失败原因。
    const reset = await findCopyJobRecord(taskId);
    expect(reset?.status).toBe("pending");
    expect(reset?.error).toBeNull();
  });

  test("并发连点两次也只排一条，不会撞主键报错（MUST 5）", async () => {
    const taskId = await makeTask("enqueue-concurrent");

    const jobs = await Promise.all([enqueueCopyDoc(taskId), enqueueCopyDoc(taskId)]);

    expect(jobs.map((job) => job.status)).toEqual(["pending", "pending"]);
    expect(await getDb().copyJob.count({ where: { taskId } })).toBe(1);
  });

  test("生成成功时四块入库，返回的四段原文段间一个空行（MUST 1、MUST 3）", async () => {
    const taskId = await makeTask("generate-ok");
    const client = fakeClient(GOOD_DRAFT);
    await enqueueCopyDoc(taskId);

    const result = await runQueueOnce(client);

    expect(result).toMatchObject({ ran: true, taskId, status: "done" });
    expect(client.calls).toHaveLength(1);
    const entry = (await listCopyDocEntries()).find((item) => item.taskId === taskId);

    expect(entry?.taskId).toBe(taskId);
    expect(entry?.doc).toEqual({ taskId, ...GOOD_DRAFT });
    expect(entry?.allText).toBe(
      [
        "云纹桌布\n奶油云纹布",
        "仿棉麻",
        "云纹落在桌面上，安静又耐看。\n限时活动开抢，先到先得。",
        RISK_TEXT,
      ].join("\n\n"),
    );
    // 落库后再读一次，确认不是只有返回值好看。
    expect(await findCopyDocRecord(taskId)).toEqual({ taskId, ...GOOD_DRAFT });
  });

  test("已有文案时再生成一次是覆盖，不堆第二份（MUST 1）", async () => {
    const taskId = await makeTask("generate-again");
    await putCopyDoc(taskId, "复合布");

    await enqueueCopyDoc(taskId);
    const entry = await generateCopyDoc(taskId, { client: fakeClient(GOOD_DRAFT) });

    expect(entry.doc.materialName).toBe("仿棉麻");
    expect(await getDb().copyDoc.count({ where: { taskId } })).toBe(1);
  });

  test("任务还没完成时不入队也不生成，说清什么时候再来（MUST 4）", async () => {
    const taskId = await makeTask("draft-task", { status: "draft" });
    const client = fakeClient(GOOD_DRAFT);

    const queued = await enqueueCopyDoc(taskId).catch((error: unknown) => error);
    const generated = await generateCopyDoc(taskId, { client }).catch((error: unknown) => error);

    expect(isAppError(queued) && queued.code).toBe("VALIDATION_FAILED");
    expect((queued as Error).message).toContain("还没有完成");
    expect(isAppError(generated) && generated.code).toBe("VALIDATION_FAILED");
    // 一次模型调用都不该发生。
    expect(client.calls).toHaveLength(0);
    expect(await getDb().copyJob.count({ where: { taskId } })).toBe(0);
    expect(await findCopyDocRecord(taskId)).toBeNull();
  });

  test("手动改文案也要求任务已完成，不给未完成任务凭空建一份（MUST 4）", async () => {
    const taskId = await makeTask("patch-draft", { status: "review" });

    const caught = await saveCopyDoc(taskId, GOOD_DRAFT).catch((error: unknown) => error);

    expect(isAppError(caught) && caught.code).toBe("VALIDATION_FAILED");
    expect((caught as Error).message).toContain("还没有完成");
    expect(await findCopyDocRecord(taskId)).toBeNull();
  });

  test("输出不合规时重问一次仍不合规就失败，库里不留半份文案（MUST 6）", async () => {
    const taskId = await makeTask("generate-bad");
    const client = fakeClient(BAD_DRAFT);
    await enqueueCopyDoc(taskId);

    const result = await runQueueOnce(client);

    expect(result).toMatchObject({ ran: true, taskId, status: "failed" });
    expect(client.calls).toHaveLength(2);
    expect(await findCopyDocRecord(taskId)).toBeNull();
    const job = await findCopyJobRecord(taskId);
    const error = job?.error as { message?: string } | null;
    expect(job?.status).toBe("failed");
    expect(error?.message).toContain("文案不合规");
  });

  test("网关没配置时报出可读原因，不是服务器内部错误（MUST 6）", async () => {
    const taskId = await makeTask("no-gateway");
    await getDb().gateway.deleteMany({ where: { role: "copy" } });

    const caught = await generateCopyDoc(taskId, { adapter: "real" }).catch((error: unknown) => error);

    expect(isAppError(caught) && caught.code).toBe("UPSTREAM_FAILED");
    expect((caught as Error).message).toContain("文案生成网关未配置");
  });

  test("开关打开时任务完成后自动排队，worker 一跑就落库（MUST 5）", async () => {
    const taskId = await makeTask("auto-on");
    const client = fakeClient(GOOD_DRAFT);

    const job = await generateCopyDocIfEnabled(taskId);
    expect(job).toEqual({ status: "pending", message: null });

    const result = await runQueueOnce(client);

    expect(result).toMatchObject({ ran: true, taskId, status: "done" });
    expect(await findCopyDocRecord(taskId)).not.toBeNull();
    expect(await findCopyJobRecord(taskId)).toBeNull();
  });

  test("开关关闭时连队都不排，手动生成照常可用（MUST 5）", async () => {
    const taskId = await makeTask("auto-off");
    await patchSettings({ autoCopy: false });
    const client = fakeClient(GOOD_DRAFT);

    const skipped = await generateCopyDocIfEnabled(taskId);

    expect(skipped).toBeNull();
    expect(await getDb().copyJob.count({ where: { taskId } })).toBe(0);

    // 关掉开关只是不自动跑，手动生成照常。
    await enqueueCopyDoc(taskId);
    const manual = await generateCopyDoc(taskId, { client });
    expect(manual.doc.materialName).toBe("仿棉麻");
  });
});
