import pg from "pg";
import { afterAll, describe, expect, test } from "vitest";

import { getDb } from "@/lib/db";
import { clearTaskData } from "../support/clear-task-data";

/**
 * e2e 前置清库（MKACG-1084）：`tests/support/clear-task-data.ts` 清掉任务与素材之后，
 * 挂在它们下面的执行、成品、校验、评审、文案与槽位必须也一条不剩。
 *
 * 这里查的是真库：级联能不能一路走到底取决于 `prisma/migrations` 中外键的
 * `ON DELETE CASCADE`，结构一改就会失效，纯单测看不出来。
 *
 * 用例自己造整条链路，跑完顺手再清一次 —— 断言「清完为空」之前已经把库里所有任务素材清掉了。
 */
const SUFFIX = "清库用例";

async function withPool<T>(run: (pool: pg.Pool) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("集成测试需要 DATABASE_URL");
  const pool = new pg.Pool({ connectionString });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

afterAll(() => withPool((pool) => clearTaskData(pool)));

describe("e2e 前置清库（集成）", () => {
  test("清掉任务与素材后，执行、成品、校验、评审、文案与槽位都跟着没了", async () => {
    const db = getDb();

    const asset = await db.asset.create({
      data: {
        name: `图案源图 ${SUFFIX}`,
        kind: "motif",
        fileName: `${SUFFIX}.png`,
        storageKey: `${SUFFIX}/${SUFFIX}.png`,
        mimeType: "image/png",
        size: 68,
      },
    });
    const task = await db.task.create({
      data: {
        title: `${SUFFIX}任务`,
        purpose: "seamless",
        assets: { create: [{ role: "motif", assetId: asset.id }] },
      },
    });
    const run = await db.run.create({
      data: {
        taskId: task.id,
        attempt: 1,
        stages: { create: [{ key: "read", name: "读取素材" }] },
        artifact: {
          create: {
            storageKey: `${SUFFIX}/${SUFFIX}-out.png`,
            mimeType: "image/png",
            bytes: 68,
            width: 1,
            height: 1,
          },
        },
        checks: { create: [{ key: "seam", label: "接缝对齐", passed: true }] },
        seam: { create: { ratio: 1.05, threshold: 1.3, passed: true } },
        reviews: { create: [{ mode: "auto", severity: "pass", body: "通过" }] },
      },
    });
    await db.copyDoc.create({
      data: {
        taskId: task.id,
        productNames: [`${SUFFIX}甲`, `${SUFFIX}乙`],
        materialName: "亚麻",
        marketingDaily: "日常文案",
        marketingPromo: "活动文案",
        riskMain: "主图风险",
        riskDetail: "详情图风险",
        riskSku: "锁定 SKU 规格图风险",
      },
    });
    await db.copyJob.create({ data: { taskId: task.id } });

    // 先确认整条链路真的落库了：不然「清完为空」证明不了级联走通。
    const seeded = {
      task: await db.task.count({ where: { id: task.id } }),
      asset: await db.asset.count({ where: { id: asset.id } }),
      run: await db.run.count({ where: { id: run.id } }),
      run_stage: await db.runStage.count({ where: { runId: run.id } }),
      artifact: await db.artifact.count({ where: { runId: run.id } }),
      check_result: await db.checkResult.count({ where: { runId: run.id } }),
      seam_result: await db.seamResult.count({ where: { runId: run.id } }),
      review: await db.review.count({ where: { runId: run.id } }),
      copy_doc: await db.copyDoc.count({ where: { taskId: task.id } }),
      copy_job: await db.copyJob.count({ where: { taskId: task.id } }),
      task_asset: await db.taskAsset.count({ where: { taskId: task.id } }),
    };
    expect(seeded).toEqual(Object.fromEntries(Object.keys(seeded).map((key) => [key, 1])));

    await withPool((pool) => clearTaskData(pool));

    // 整表为空：清的是全库而不是按名字前缀挑，连续跑才不会再撞上一轮的数据。
    const left = {
      task: await db.task.count(),
      asset: await db.asset.count(),
      run: await db.run.count(),
      run_stage: await db.runStage.count(),
      artifact: await db.artifact.count(),
      check_result: await db.checkResult.count(),
      seam_result: await db.seamResult.count(),
      review: await db.review.count(),
      copy_doc: await db.copyDoc.count(),
      copy_job: await db.copyJob.count(),
      task_asset: await db.taskAsset.count(),
    };
    expect(left).toEqual(Object.fromEntries(Object.keys(left).map((key) => [key, 0])));
  });

  test("连着清两次不报错：e2e 前置在空库上也要能跑", async () => {
    await withPool((pool) => clearTaskData(pool));
    await expect(withPool((pool) => clearTaskData(pool))).resolves.toBeUndefined();
  });
});
