import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { getDb } from "@/lib/db";
import { isAppError } from "@/lib/errors";
import { VisionError, type VisionAnalyzer } from "@/modules/gateway/vision";
import { createRunRecord, finishRunRecord } from "@/modules/pipeline/repo";
import { stagePlanOf } from "@/modules/pipeline/plan";
import type { TaskPurpose } from "@/modules/task/schema";
import {
  approveTask,
  getValidation,
  judgeRun,
  measureSeamOf,
  reworkTask,
} from "@/modules/validation/service";
import {
  findSeamResult,
  insertReview,
  listCheckResults,
  listReviews,
  saveCheckResults,
  saveSeamResult,
} from "@/modules/validation/repo";
import { checkItemsOf, judgedItemsOf } from "@/modules/validation/checks";
import type { CopyClient } from "@/modules/gateway/copy";
import { findCopyDocRecord, findCopyJobRecord } from "@/modules/copy/repo";
import { generateCopyDoc } from "@/modules/copy/service";
import { copyJobStore } from "@/modules/copy/store";
import { createCopyWorker } from "@/modules/copy/worker";
import { patchSettings } from "@/modules/setting/service";

/**
 * 五项自检、接缝落差与评审记录的落库（MKACG-1074）。
 *
 * 单测覆盖的是判定算法与文案，这一层跑真 PostgreSQL：
 * 「重复判定不堆行」「用户仍然通过只加人工结论、不改自检」「重做保留旧记录」
 * 这些要求都是相对库里的既有行说的，只有真库能验。
 *
 * 数据自带后缀，跑完连同执行与结论一起删掉。
 */
const SUFFIX = "校验集成";

async function clearData(): Promise<void> {
  // 执行、自检、接缝、评审都跟着任务级联删。
  await getDb().task.deleteMany({ where: { title: { contains: SUFFIX } } });
}

beforeAll(clearData);
afterAll(clearData);

async function seedTask(purpose: TaskPurpose, status = "review"): Promise<string> {
  const task = await getDb().task.create({
    data: { title: `${SUFFIX} ${purpose} ${randomUUID().slice(0, 8)}`, purpose, status },
    select: { id: true },
  });
  return task.id;
}

/** 造一条已完成的执行，模拟 worker 跑完四段的样子。 */
async function seedDoneRun(taskId: string, purpose: TaskPurpose, attempt = 1): Promise<string> {
  const record = await createRunRecord(
    taskId,
    attempt,
    stagePlanOf(purpose).map((entry) => entry.key),
  );
  await finishRunRecord(record.id, { status: "done", now: new Date() });
  return record.id;
}

function outcomesOf(purpose: TaskPurpose, passAll: boolean) {
  const items = checkItemsOf(purpose);
  return items.map((item, index) => ({
    key: item.key,
    name: item.name,
    label: item.label,
    passed: passAll || index === 0,
    reason: passAll || index === 0 ? null : "右上方抱枕比左下角亮一档",
  }));
}

/** 材质名命中禁用字、商品名一个三字一个两字：修正救不回来，必须整体失败。 */
const BAD_COPY_DRAFT = {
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

function fakeCopyClient(payload: unknown): CopyClient {
  return {
    async complete() {
      return JSON.stringify(payload);
    },
  };
}

/** 照 `startCopyWorker` 的做法跑一轮文案队列：认领一条任务，用它自己的生成器产出文案。 */
async function runCopyQueueOnce(client: CopyClient) {
  const worker = createCopyWorker({
    store: copyJobStore,
    generate: (taskId) => generateCopyDoc(taskId, { client }),
  });
  return worker.runOnce();
}

describe("自检与评审记录（集成）", () => {
  test("重复判定同一执行不堆行，值按最后一次覆盖", async () => {
    const taskId = await seedTask("compose");
    const runId = await seedDoneRun(taskId, "compose");

    await saveCheckResults(runId, outcomesOf("compose", false));
    await saveCheckResults(runId, outcomesOf("compose", true));

    const records = await listCheckResults(runId);
    expect(records).toHaveLength(checkItemsOf("compose").length);
    expect(records.every((record) => record.passed)).toBe(true);
    // 项名不进 check_result：改文案不该让历史记录的项名跟着变。
    expect(records.every((record) => record.reason === null)).toBe(true);
  });

  test("接缝落差一条执行只留一行", async () => {
    const taskId = await seedTask("seamless");
    const runId = await seedDoneRun(taskId, "seamless");

    await saveSeamResult(runId, { ratio: 2.4, threshold: 1.3, passed: false, reason: "右缘大花未跨边界续接" });
    await saveSeamResult(runId, { ratio: 1.1, threshold: 1.3, passed: true, reason: "首末两列接得上" });

    const record = await findSeamResult(runId);
    expect(record).toMatchObject({ ratio: 1.1, threshold: 1.3, passed: true });
  });

  test("AC-1089 折边前量好的落差直接落库，不按折过的图重算", async () => {
    const taskId = await seedTask("seamless");
    const runId = await seedDoneRun(taskId, "seamless");

    // 折过的成品图首末列逐像素相同，现算只会得到 0；worker 交进来的是折边前量好的那一份。
    const image = {
      bytes: await sharp({
        create: { width: 8, height: 8, channels: 3, background: { r: 40, g: 60, b: 80 } },
      })
        .png()
        .toBuffer(),
      mimeType: "image/png",
    };
    const seam = {
      ratio: 2.5,
      threshold: 1.3,
      passed: false,
      reason: "右缘大花未跨边界续接，平铺会出现断花",
    };
    const analyzer: VisionAnalyzer = {
      analyzeImage: async () =>
        JSON.stringify({
          checks: judgedItemsOf("seamless").map((item) => ({
            key: item.key,
            passed: true,
            reason: "",
          })),
        }),
    };

    await judgeRun({ runId, purpose: "seamless", image, seam }, { analyzer, reviewMode: false });

    // 落库的是折边前那份数值，不是对折过的图现算出来的 0。
    expect(await findSeamResult(runId)).toMatchObject({ ratio: 2.5, threshold: 1.3, passed: false });

    const view = await getValidation(taskId);
    expect(view.seam?.display).toBe("原始输出接缝落差 2.50 · 阈值 1.3 · 未通过");
    // 引用接缝落差的项跟着未通过并带上原因：视觉判定说通过也盖不过它。
    expect(
      view.checks
        .filter((check) => check.name === "接缝连续" || check.name === "四方连续达标")
        .map((check) => [check.name, check.passed, check.reason]),
    ).toEqual([
      ["接缝连续", false, "右缘大花未跨边界续接，平铺会出现断花"],
      ["四方连续达标", false, "右缘大花未跨边界续接，平铺会出现断花"],
    ]);
  });

  test("没有判定记录时五项都是未判定，绝不算通过", async () => {
    const taskId = await seedTask("compose");
    await seedDoneRun(taskId, "compose");

    const view = await getValidation(taskId);

    expect(view.checks.map((check) => check.name)).toEqual(["透视贴合", "光影统一", "布料垂坠", "边缘干净", "图案比例"]);
    expect(view.checks.every((check) => check.passed === null)).toBe(true);
    expect(view.summary).toEqual({ passed: 0, failed: 0, undetermined: 5, allPassed: false });
    expect(view.allPassed).toBe(false);
    expect(view.needsDecision).toBe(true);
    expect(view.message).toBeNull();
  });

  test("判定过的项按用途顺序装配，项名取自清单而不是库里的副本", async () => {
    const taskId = await seedTask("seamless");
    const runId = await seedDoneRun(taskId, "seamless");
    // 三项交给视觉评审判定，两项交给接缝落差：后者记在 seam_result 而不是 check_result。
    await saveCheckResults(
      runId,
      judgedItemsOf("seamless").map((item, index) => ({
        key: item.key,
        name: item.name,
        label: item.label,
        passed: index === 0,
        reason: index === 0 ? null : "上缘花枝断开",
      })),
    );
    await saveSeamResult(runId, { ratio: 1.6, threshold: 1.3, passed: false, reason: "上缘花枝断开" });

    const view = await getValidation(taskId);

    expect(view.checks.map((check) => [check.name, check.passed])).toEqual([
      ["接缝连续", null],
      ["肌理均匀", true],
      ["无突兀碎块", false],
      ["图案比例", false],
      ["四方连续达标", null],
    ]);
    expect(view.seam?.display).toBe("原始输出接缝落差 1.60 · 阈值 1.3 · 未通过");
    expect(view.needsDecision).toBe(true);
  });

  test("仍有未通过项时点「仍然通过」：任务完成，留一条人工结论，自检一个字不改", async () => {
    const taskId = await seedTask("compose");
    const runId = await seedDoneRun(taskId, "compose");
    await saveCheckResults(runId, outcomesOf("compose", false));
    const before = await listCheckResults(runId);

    const result = await approveTask(taskId, "客户赶时间，先交付");

    expect(result.status).toBe("done");
    expect(result.summary.allPassed).toBe(false);
    expect(await listCheckResults(runId)).toEqual(before);
    const [review] = await listReviews(runId);
    expect(review.mode).toBe("manual");
    expect(review.body.split("\n")).toEqual([
      "用户仍然通过",
      "未通过项：光影统一（右上方抱枕比左下角亮一档）；布料垂坠（右上方抱枕比左下角亮一档）；边缘干净（右上方抱枕比左下角亮一档）；图案比例（右上方抱枕比左下角亮一档）",
      "补充说明：客户赶时间，先交付",
    ]);
    expect(result.reviewId).toBe(review.id);
    expect((await getDb().task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe("done");
  });

  test("五项全通过时「通过并完成」不写人工结论", async () => {
    const taskId = await seedTask("compose");
    const runId = await seedDoneRun(taskId, "compose");
    await saveCheckResults(runId, outcomesOf("compose", true));

    const result = await approveTask(taskId);

    expect(result).toMatchObject({ status: "done", reviewId: null });
    expect(await listReviews(runId)).toEqual([]);
  });

  test("已经完成的任务再点通过被挡住（409 而不是静默成功）", async () => {
    const taskId = await seedTask("compose", "done");
    await seedDoneRun(taskId, "compose");

    const caught = await approveTask(taskId).catch((error: unknown) => error);

    expect(isAppError(caught)).toBe(true);
    if (!isAppError(caught)) throw new Error("重复通过应当抛出 AppError");
    expect(caught.code).toBe("CONFLICT");
    expect(caught.status).toBe(409);
  });

  test("还没执行过的任务没有可校验的内容", async () => {
    const taskId = await seedTask("compose", "draft");

    const caught = await approveTask(taskId).catch((error: unknown) => error);

    expect(isAppError(caught)).toBe(true);
    if (!isAppError(caught)) throw new Error("没有执行结果应当抛出 AppError");
    expect(caught.message).toContain("还没有执行结果");
  });

  test("按建议重做：旧执行与它的结论原样保留，重做原因记在旧执行上", async () => {
    const taskId = await seedTask("seamless");
    const firstRunId = await seedDoneRun(taskId, "seamless");
    await saveCheckResults(firstRunId, outcomesOf("seamless", false));
    const before = await listCheckResults(firstRunId);

    const result = await reworkTask(taskId, { directions: ["明暗", "肌理轻重"], note: "右侧更明显" });

    expect(result.run.attempt).toBe(2);
    expect(result.run.id).not.toBe(firstRunId);
    expect(await listCheckResults(firstRunId)).toEqual(before);
    const [request] = await listReviews(firstRunId);
    expect(request.mode).toBe("manual");
    expect(request.severity).toBe("suggest");
    expect(request.body.split("\n")).toEqual(["按建议重做", "调整方向：明暗、肌理轻重", "其它调整意见：右侧更明显"]);
    expect(result.requestReviewId).toBe(request.id);
    // 新执行还没有任何判定。
    expect(await listCheckResults(result.run.id)).toEqual([]);
  });

  test("执行中的任务不接受重做", async () => {
    const taskId = await seedTask("compose", "running");
    await seedDoneRun(taskId, "compose");

    const caught = await reworkTask(taskId, { directions: [], note: "" }).catch((error: unknown) => error);

    expect(isAppError(caught)).toBe(true);
    if (!isAppError(caught)) throw new Error("执行中的任务重做应当抛出 AppError");
    expect(caught.code).toBe("CONFLICT");
    expect(caught.status).toBe(409);
  });

  test("重做后五项全通过时给出「已按建议重做」文案，两次执行都在历史里", async () => {
    const taskId = await seedTask("compose");
    const firstRunId = await seedDoneRun(taskId, "compose");
    await saveCheckResults(firstRunId, outcomesOf("compose", false));
    const rework = await reworkTask(taskId, { directions: ["明暗"], note: "" });

    await saveCheckResults(rework.run.id, outcomesOf("compose", true));
    // 重做是因为上一条被指出问题；旧执行上的那条建议仍在。
    await insertReview(firstRunId, {
      mode: "auto",
      severity: "high",
      direction: "明暗",
      body: "右侧抱枕高光过曝",
    });

    const view = await getValidation(taskId);

    expect(view.run).toMatchObject({ id: rework.run.id, attempt: 2 });
    expect(view.allPassed).toBe(true);
    expect(view.needsDecision).toBe(false);
    expect(view.message).toBe("已按建议重做，自检全部通过");
    // 旧执行的自检记录没被覆盖掉。
    expect(await listCheckResults(firstRunId)).toHaveLength(checkItemsOf("compose").length);
    // 旧执行上的评审意见也在，新执行还没评审过。
    expect((await listReviews(firstRunId)).map((review) => review.body)).toContain("右侧抱枕高光过曝");
    expect(await listReviews(rework.run.id)).toEqual([]);
  });

  test("AC-05-6 关掉评审模式只判五项自检，不调评审能力也不写评审行", async () => {
    const taskId = await seedTask("seamless");
    const runOff = await seedDoneRun(taskId, "seamless");
    const runOn = await seedDoneRun(taskId, "seamless", 2);

    // 自检与评审的提示词结尾各自要一个 JSON 键，据此区分是哪一次调用。
    const calls: string[] = [];
    const analyzer: VisionAnalyzer = {
      analyzeImage: async (input) => {
        const review = input.prompt.includes('"reviews"');
        calls.push(review ? "review" : "check");
        return review
          ? JSON.stringify({ reviews: [{ severity: "high", direction: "明暗", body: "右侧偏亮" }] })
          : JSON.stringify({
              checks: judgedItemsOf("seamless").map((item) => ({
                key: item.key,
                passed: true,
                reason: "",
              })),
            });
      },
    };
    const image = {
      bytes: await sharp({
        create: { width: 8, height: 8, channels: 3, background: { r: 40, g: 60, b: 80 } },
      })
        .png()
        .toBuffer(),
      mimeType: "image/png",
    };

    const off = await judgeRun({ runId: runOff, purpose: "seamless", image }, { analyzer, reviewMode: false });

    expect(off.reviews).toBe(0);
    // 评审模式关掉就是一次也不调，不是调了不存（PRD MUST 7）。
    expect(calls).toEqual(["check"]);
    expect(await listReviews(runOff)).toEqual([]);
    // 自检与接缝落差照常：关掉评审不影响判定与落库。
    expect(await listCheckResults(runOff)).toHaveLength(5);
    expect(await findSeamResult(runOff)).not.toBeNull();

    calls.length = 0;
    const on = await judgeRun({ runId: runOn, purpose: "seamless", image }, { analyzer, reviewMode: true });

    // 开着的时候是两次独立调用：自检一次、评审一次（MUST NOT「评审替代校验项」）。
    expect(calls).toEqual(["check", "review"]);
    expect(on.reviews).toBe(1);
    expect((await listReviews(runOn)).map((review) => review.mode)).toEqual(["auto"]);
  });

  test("通过之后排的文案生成失败，任务状态与自检结论一个字不动（AC-06-6）", async () => {
    await patchSettings({ autoCopy: true });
    const taskId = await seedTask("compose");
    const runId = await seedDoneRun(taskId, "compose");
    await saveCheckResults(runId, outcomesOf("compose", false));
    const checksBefore = await listCheckResults(runId);

    const approved = await approveTask(taskId);
    expect(approved.status).toBe("done");
    expect((await findCopyJobRecord(taskId))?.status, "通过之后应当排一条文案生成").toBe(
      "pending",
    );

    // 这个文件里别的用例点通过时也会排进文案队列：先清干净，只留这一条，断言才确定。
    await getDb().copyJob.deleteMany({ where: { taskId: { not: taskId } } });

    // 模型输出不合规：这一轮生成失败，但任务与自检结论必须原样留着（文案是附带产出）。
    const ran = await runCopyQueueOnce(fakeCopyClient(BAD_COPY_DRAFT));
    expect(ran).toMatchObject({ ran: true, taskId, status: "failed" });
    expect((await findCopyJobRecord(taskId))?.status, "任务那条应当落成失败").toBe("failed");
    expect(await findCopyDocRecord(taskId)).toBeNull();

    const view = await getValidation(taskId);
    expect(view.status).toBe("done");
    expect(view.allPassed).toBe(false);
    expect(await listCheckResults(runId)).toEqual(checksBefore);
  });
  test("AC-1 8K 成品图经判定链路压成 ≤1536 的 JPEG 送给视觉网关，接缝落差仍按原始字节量", async () => {
    const taskId = await seedTask("seamless");
    const runId = await seedDoneRun(taskId, "seamless");
    const source = await sharp({
      create: { width: 8192, height: 6144, channels: 3, background: { r: 120, g: 160, b: 200 } },
    })
      .png()
      .toBuffer();
    const received: string[] = [];
    const analyzer: VisionAnalyzer = {
      analyzeImage: async (input) => {
        received.push(input.image);
        return JSON.stringify({
          checks: judgedItemsOf("seamless").map((item) => ({
            key: item.key,
            passed: true,
            reason: "",
          })),
        });
      },
    };

    await judgeRun(
      { runId, purpose: "seamless", image: { bytes: source, mimeType: "image/png" } },
      { analyzer, reviewMode: false },
    );

    expect(received).toHaveLength(1);
    expect(received[0].startsWith("data:image/jpeg;base64,")).toBe(true);
    const decoded = Buffer.from(received[0].slice(received[0].indexOf(",") + 1), "base64");
    const meta = await sharp(decoded).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(1536);
    expect(meta.format).toBe("jpeg");

    // 接缝落差按原始字节量：与对原图直接调用 measureSeamOf 的结论一致。
    const expected = await measureSeamOf(source);
    expect(await findSeamResult(runId)).toMatchObject({
      ratio: expected.ratio,
      threshold: expected.threshold,
      passed: expected.passed,
    });
  });

  test("AC-1 接缝落差照的是原图：压缩后的 JPEG 算出来的比值与原图不同", async () => {
    const width = 64;
    const pixels = Buffer.alloc(width * width * 3);
    for (let y = 0; y < width; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 3;
        const red = Math.round((x / (width - 1)) * 255);
        pixels[offset] = red;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 255 - red;
      }
    }
    const source = await sharp(pixels, { raw: { width, height: width, channels: 3 } })
      .png()
      .toBuffer();
    const compressed = await sharp(source).jpeg({ quality: 85 }).toBuffer();

    const originalVerdict = await measureSeamOf(source);
    const compressedVerdict = await measureSeamOf(compressed);
    expect(compressedVerdict.ratio).not.toBe(originalVerdict.ratio);

    const taskId = await seedTask("seamless");
    const runId = await seedDoneRun(taskId, "seamless");
    const analyzer: VisionAnalyzer = {
      analyzeImage: async () =>
        JSON.stringify({
          checks: judgedItemsOf("seamless").map((item) => ({
            key: item.key,
            passed: true,
            reason: "",
          })),
        }),
    };

    await judgeRun(
      { runId, purpose: "seamless", image: { bytes: source, mimeType: "image/png" } },
      { analyzer, reviewMode: false },
    );

    expect(await findSeamResult(runId)).toMatchObject({ ratio: originalVerdict.ratio });
  });

  test("AC-2 判定失败把原因写进这次执行的判定结果，五项仍是未判定", async () => {
    const taskId = await seedTask("compose");
    const runId = await seedDoneRun(taskId, "compose");
    const image = {
      bytes: await sharp({
        create: { width: 8, height: 8, channels: 3, background: { r: 40, g: 60, b: 80 } },
      })
        .png()
        .toBuffer(),
      mimeType: "image/png",
    };
    const analyzer: VisionAnalyzer = {
      analyzeImage: async () => {
        throw new VisionError("调用图片理解网关失败：请求超时（120 秒内没有响应）");
      },
    };

    await expect(
      judgeRun({ runId, purpose: "compose", image }, { analyzer, reviewMode: false }),
    ).rejects.toThrow("请求超时");

    const view = await getValidation(taskId);
    expect(view.judgeFailure).toBe(
      "自检判定失败：调用图片理解网关失败：请求超时（120 秒内没有响应）",
    );
    expect(view.checks.every((check) => check.passed === null)).toBe(true);
  });

  test("AC-2 没有视觉网关时记为未判定，不写判定失败原因", async () => {
    const taskId = await seedTask("compose");
    const runId = await seedDoneRun(taskId, "compose");
    const image = {
      bytes: await sharp({
        create: { width: 8, height: 8, channels: 3, background: { r: 40, g: 60, b: 80 } },
      })
        .png()
        .toBuffer(),
      mimeType: "image/png",
    };

    await judgeRun({ runId, purpose: "compose", image }, { analyzer: null, reviewMode: false });

    const view = await getValidation(taskId);
    expect(view.judgeFailure).toBeNull();
    expect(view.checks.every((check) => check.passed === null)).toBe(true);
  });
});
