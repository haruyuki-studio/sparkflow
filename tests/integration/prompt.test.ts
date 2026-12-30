import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { getDb } from "@/lib/db";
import { STAGE_KEYS, type StageKey } from "@/modules/pipeline/constants";
import {
  buildStagePrompt,
  type StageHandler,
  type StageHandlers,
  type StageImage,
} from "@/modules/pipeline/handlers";
import { stagePlanOf } from "@/modules/pipeline/plan";
import { listRunRecords, listRunStageRecords } from "@/modules/pipeline/repo";
import { getTaskPrompts, startRun } from "@/modules/pipeline/service";
import { pipelineStore } from "@/modules/pipeline/store";
import { createPipelineWorker } from "@/modules/pipeline/worker";
import type { TaskPurpose } from "@/modules/task/schema";
import { getTask } from "@/modules/task/service";

/**
 * 提示词落库与回显（F-05，MKACG-1095）。
 *
 * 单测验的是怎么拼、什么时候写；这一层跑真 PostgreSQL，验两件只有真库能验的事：
 * 跑完一次执行后 `run_stage.prompt` 四段都非空、且与当时拼出来的逐字一致；
 * 没跑过的任务打开详情页能拿到按当前参数现拼的提示词，但库里不多出一行。
 *
 * 出图换成桩：这一段验的是提示词，不是生成质量。数据自带后缀，跑完连执行一起删掉。
 */
const SUFFIX = "提示词集成";

const PNG: StageImage = { bytes: Buffer.from("png-bytes"), mimeType: "image/png", width: 8, height: 8 };

async function clearData(): Promise<void> {
  // 执行与阶段行跟着任务级联删。
  await getDb().task.deleteMany({ where: { title: { contains: SUFFIX } } });
}

beforeAll(clearData);
afterAll(clearData);

async function seedTask(purpose: TaskPurpose): Promise<string> {
  const task = await getDb().task.create({
    data: {
      title: `${SUFFIX} ${purpose} ${randomUUID().slice(0, 8)}`,
      purpose,
      ratio: "4:3",
      material: "TPU",
      outputSize: "8K",
      sceneStyle: "奶油原木",
      category: "餐桌垫",
      surface: "书桌",
      unifyLight: true,
    },
    select: { id: true },
  });
  return task.id;
}

/** 只给被测用途的四段实现，其余段落到兜底：真实现必须十段都有，这里不关心别的用途。 */
function stageHandlers(overrides: Partial<Record<StageKey, StageHandler>>): StageHandlers {
  const fallback: StageHandler = async () => {
    throw new Error("这个用途不该跑到这一段");
  };
  const entries = STAGE_KEYS.map((key) => [key, overrides[key] ?? fallback] as const);
  return Object.fromEntries(entries) as StageHandlers;
}

/** 成品图落盘换成桩：不写磁盘，但按 worker 的接口交回一本账。 */
const stubWriteArtifact = async (input: { runId: string; attempt: number; image: StageImage }) => ({
  storageKey: `artifacts/${input.runId}/attempt-${input.attempt}.png`,
  mimeType: "image/png",
  bytes: input.image.bytes.byteLength,
  width: 8,
  height: 8,
});

describe("提示词落库与回显（F-05）", () => {
  test("AC-F05-3 跑完一次执行后四段提示词都在库里，与当时拼出来的一致", async () => {
    const taskId = await seedTask("scene");
    const run = await startRun(taskId);
    const task = await getTask(taskId);
    const plan = stagePlanOf("scene");

    const worker = createPipelineWorker({
      store: pipelineStore,
      handlers: stageHandlers({
        read: async () => ({ log: "已读取图案源图与场景底图" }),
        scene: async () => ({ log: "生成场景完成", image: PNG }),
        enlight: async () => ({ log: "统一光影完成", image: PNG }),
        emit: async () => ({ log: "输出成品图", image: PNG }),
      }),
      writeArtifact: stubWriteArtifact,
      judge: async () => {},
    });

    expect(await worker.runOnce()).toMatchObject({ ran: true, status: "done" });

    const stages = await listRunStageRecords(run.id);
    expect(stages).toHaveLength(4);
    for (const entry of plan) {
      const record = stages.find((stage) => stage.key === entry.key);
      expect(record?.prompt).toBe(buildStagePrompt(task, entry));
      expect(record?.prompt).not.toBe("");
    }

    // 接口回显的就是库里这一份，不重新拼；顺序仍按用途的四段计划。
    const prompts = await getTaskPrompts(taskId);
    expect(prompts.runId).toBe(run.id);
    expect(prompts.attempt).toBe(1);
    expect(prompts.stages.map((stage) => stage.key)).toEqual(plan.map((entry) => entry.key));
    expect(prompts.stages.map((stage) => stage.prompt)).toEqual(
      plan.map((entry) => buildStagePrompt(task, entry)),
    );
  });

  test("AC-F05-5 没有执行记录时按当前参数现拼提示词，且不写库", async () => {
    const taskId = await seedTask("scene");
    const task = await getTask(taskId);
    const plan = stagePlanOf("scene");

    const prompts = await getTaskPrompts(taskId);

    expect(prompts.runId).toBeNull();
    expect(prompts.attempt).toBeNull();
    expect(prompts.stages.map((stage) => stage.key)).toEqual(plan.map((entry) => entry.key));
    expect(prompts.stages.map((stage) => stage.prompt)).toEqual(
      plan.map((entry) => buildStagePrompt(task, entry)),
    );
    // 场景用途那一段带上成品规格与场景风格，界面上看到的就是用户要的提示词。
    expect(prompts.stages[1].prompt).toContain("成品规格：");
    expect(prompts.stages[1].prompt).toContain("场景风格：奶油原木");

    // 预览不落库：库里连执行行都没有，更没有阶段行。
    expect(await listRunRecords(taskId)).toHaveLength(0);
    expect(await getDb().runStage.count({ where: { run: { taskId } } })).toBe(0);
  });
});
