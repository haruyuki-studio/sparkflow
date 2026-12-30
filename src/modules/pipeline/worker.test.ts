import { describe, expect, it } from "vitest";
import { StageError } from "@/lib/job-failure";
import { PIPELINE_ERROR_CODES, STAGE_KEY_LABELS, STAGE_KEYS, type StageKey } from "./constants";
import { buildStagePrompt, type StageHandler, type StageHandlers, type StageImage } from "./handlers";
import { stagePlanOf } from "./plan";
import { createPipelineWorker, type JudgeHookInput } from "./worker";
import type { ArtifactInput, ClaimedRun, PipelineStore, PipelineTaskSnapshot } from "./store";

/**
 * 四段编排（MKACG-1071）。
 *
 * store 用内存实现：worker 只依赖 `PipelineStore` 接口，于是「逐段推进」「第 2 段失败后
 * 后续段不开始」「重启恢复」都能直接断言，不必连数据库。
 *
 * AC-04-1 四段顺序固定；AC-04-2 第 2 段失败则后续段仍 pending、任务进 failed。
 */

const TASK: PipelineTaskSnapshot = {
  id: "task-1",
  title: "亚麻桌布贴图",
  purpose: "compose",
  ratio: "4:3",
  material: "亚麻",
  outputSize: "1024x1024",
  sceneStyle: null,
  category: "桌布",
  surface: null,
  unifyLight: false,
  assetIds: { motif: "asset-1", scene: "asset-2" },
};

interface MemoryStage {
  key: StageKey;
  name: string;
  status: string;
  log: string | null;
  error: unknown;
  /** 段开始时写进来的提示词（MKACG-1095）。 */
  prompt: string | null;
}

interface MemoryRun {
  runId: string;
  taskId: string;
  attempt: number;
  status: string;
  stages: MemoryStage[];
}

/** 只实现 worker 用到的四种动作，其余全部记在 `calls` 里供断言。 */
function createMemoryStore(run: MemoryRun) {
  const taskStatuses: string[] = [];
  const artifacts: ArtifactInput[] = [];
  const calls: string[] = [];
  let queue: MemoryRun[] = [run];

  const store: PipelineStore = {
    async claimNextRun(): Promise<ClaimedRun | null> {
      const next = queue.shift();
      if (!next) return null;
      next.status = "running";
      calls.push("claim");
      return { runId: next.runId, taskId: next.taskId, attempt: next.attempt, task: TASK };
    },
    async markStageRunning(_runId, key, input) {
      const stage = run.stages.find((item) => item.key === key);
      if (stage) {
        stage.status = "running";
        stage.prompt = input.prompt;
      }
      calls.push(`running:${key}`);
      return stage ? 1 : 0;
    },
    async finishStage(_runId, key, input) {
      const stage = run.stages.find((item) => item.key === key);
      if (!stage) return 0;
      stage.status = input.status;
      stage.log = input.log;
      stage.error = input.error;
      calls.push(`${input.status}:${key}`);
      return 1;
    },
    async finishRun(_runId, input) {
      run.status = input.status;
      calls.push(`run:${input.status}`);
      return 1;
    },
    async setTaskStatus(_taskId, status) {
      taskStatuses.push(status);
    },
    async saveArtifact(input) {
      artifacts.push(input);
    },
    async failInterrupted() {
      return 0;
    },
  };

  return {
    store,
    calls,
    taskStatuses,
    artifacts,
    /** 测试里补一条待执行，模拟重做。 */
    enqueue(next: MemoryRun) {
      queue = [next];
    },
  };
}

function memoryRun(): MemoryRun {
  return {
    runId: "run-1",
    taskId: TASK.id,
    attempt: 1,
    status: "pending",
    stages: ["read", "compose", "selfcheck", "emit"].map((key) => ({
      key: key as StageKey,
      name: STAGE_KEY_LABELS[key as StageKey],
      status: "pending",
      log: null,
      error: null,
      prompt: null,
    })),
  };
}

const PNG: StageImage = { bytes: Buffer.from("png-bytes"), mimeType: "image/png", width: 8, height: 8 };

/**
 * 只给「贴图合成」这条用途的四段实现，其余段落到兜底：
 * 真实实现必须十段都有，测试关心的是顺序与失败传播，不关心别的用途。
 */
function stageHandlers(overrides: Partial<Record<StageKey, StageHandler>> = {}): StageHandlers {
  const fallback: StageHandler = async () => {
    throw new Error("这个用途不该跑到这一段");
  };
  const entries = STAGE_KEYS.map((key) => [key, overrides[key] ?? fallback] as const);
  return Object.fromEntries(entries) as StageHandlers;
}

/** 中间段都交同一张图；`emit` 交成品图。 */
function happyHandlers(): StageHandlers {
  const repaint: StageHandler = async (context) => ({
    log: `${context.stage.name}完成`,
    image: PNG,
  });
  return stageHandlers({
    read: async () => ({ log: "已读取图案源图与场景底图" }),
    compose: repaint,
    selfcheck: repaint,
    emit: async () => ({ log: "输出 8K 成品图", image: PNG }),
  });
}

const writeArtifact = async () => ({
  storageKey: "artifacts/run-1/attempt-1.png",
  mimeType: "image/png",
  bytes: PNG.bytes.byteLength,
  width: 8,
  height: 8,
});

/** 五项自检由 validation 模块负责，四段编排的测试只关心「什么时候被叫到」。 */
const noJudge = async () => {};

describe("createPipelineWorker", () => {
  it("AC-04-1 四段按顺序推进，结束后执行完成、任务进待校验", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: happyHandlers(),
      writeArtifact,
      judge: noJudge,
    });

    const result = await worker.runOnce();

    expect(result).toEqual({ ran: true, runId: "run-1", status: "done" });
    expect(memory.calls).toEqual([
      "claim",
      "running:read",
      "done:read",
      "running:compose",
      "done:compose",
      "running:selfcheck",
      "done:selfcheck",
      "running:emit",
      "done:emit",
      "run:done",
    ]);
    expect(run.stages.map((stage) => stage.status)).toEqual(["done", "done", "done", "done"]);
    expect(run.stages.map((stage) => stage.name)).toEqual([
      "读取素材",
      "贴图合成",
      "自检（接缝 · 光影）",
      "输出成品",
    ]);
    // 任务状态由执行派生：开始跑是 running，四段完成是 review。
    expect(memory.taskStatuses).toEqual(["running", "review"]);
    expect(memory.artifacts).toHaveLength(1);
    expect(memory.artifacts[0].storageKey).toBe("artifacts/run-1/attempt-1.png");
  });

  it("AC-F05-3 四段的提示词在段开始时落库，与 buildStagePrompt 的结果一致", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const base = happyHandlers();
    /** 处理器被叫到时，这一段的提示词应当已经在库里：先写提示词，再跑这一段。 */
    let promptWhileRunning: string | null = null;
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: {
        ...base,
        compose: async (context) => {
          promptWhileRunning = run.stages[1].prompt;
          return { log: `${context.stage.name}完成`, image: PNG };
        },
      },
      writeArtifact,
      judge: noJudge,
    });

    await worker.runOnce();

    const plan = stagePlanOf(TASK.purpose);
    expect(run.stages.map((stage) => stage.prompt)).toEqual(
      plan.map((entry) => buildStagePrompt(TASK, entry)),
    );
    expect(promptWhileRunning).toBe(buildStagePrompt(TASK, plan[1]));
    // 四段都跑完了，四段都留下了提示词，没有一段是空的。
    expect(run.stages.every((stage) => (stage.prompt ?? "").length > 0)).toBe(true);
  });

  it("AC-F05-3 失败段之后的阶段没有开始，提示词留空", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: stageHandlers({
        read: async () => ({ log: "已读取素材" }),
        compose: async () => {
          throw new Error("上游拒绝了这次生成");
        },
      }),
      writeArtifact,
      judge: noJudge,
    });

    await worker.runOnce();

    // 失败的这一段提示词在，因为它开始时已经写进去了；后面的段没开始，提示词仍是空的。
    expect(run.stages[1].prompt).toBe(buildStagePrompt(TASK, stagePlanOf(TASK.purpose)[1]));
    expect(run.stages[2].prompt).toBeNull();
    expect(run.stages[3].prompt).toBeNull();
  });

  it("AC-04-2 第 2 段失败后第 3、4 段仍是等待，任务进 failed", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: stageHandlers({
        read: async () => ({ log: "已读取图案源图与场景底图" }),
        compose: async () => {
          throw new Error("上游拒绝了这次生成");
        },
        emit: async () => ({ log: "输出 8K 成品图", image: PNG }),
      }),
      writeArtifact,
      judge: noJudge,
    });

    const result = await worker.runOnce();

    expect(result.status).toBe("failed");
    expect(run.status).toBe("failed");
    expect(run.stages.map((stage) => stage.status)).toEqual(["done", "failed", "pending", "pending"]);
    expect(memory.taskStatuses).toEqual(["running", "failed"]);
    // 没有成品图：失败的执行不能拿旧图冒充。
    expect(memory.artifacts).toHaveLength(0);
    // 失败段之后的阶段没有被点亮。
    expect(memory.calls).not.toContain("running:selfcheck");
    expect(memory.calls).not.toContain("running:emit");

    const failed = run.stages[1];
    expect(failed.error).toMatchObject({ message: "上游拒绝了这次生成" });
  });

  it("AC-1083-4 落盘失败：段与执行记业务码与中文原因，不记服务器路径", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const denied = Object.assign(
      new Error("EACCES: permission denied, open '/srv/sparkflow/data/uploads/artifacts/run-1/attempt-1.png'"),
      { code: "EACCES" },
    );
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: happyHandlers(),
      writeArtifact: async () => {
        throw new StageError(
          PIPELINE_ERROR_CODES.artifactWriteFailed,
          "成品图写不进磁盘目录，请检查上传目录权限与可用空间",
          { cause: denied },
        );
      },
      judge: noJudge,
    });

    const result = await worker.runOnce();

    expect(result.status).toBe("failed");
    const recorded = run.stages[3].error as { code: string; message: string };
    expect(recorded).toMatchObject({
      code: "ARTIFACT_WRITE_FAILED",
      message: "成品图写不进磁盘目录，请检查上传目录权限与可用空间",
    });
    expect(recorded.message).not.toContain("EACCES");
    expect(recorded.message).not.toContain("/srv");
    expect(memory.artifacts).toHaveLength(0);
  });

  it("emit 没有交出成品图时判这次执行失败", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: stageHandlers({
        read: async () => ({ log: "已读取素材" }),
        compose: async () => ({ log: "贴图合成完成", image: PNG }),
        selfcheck: async () => ({ log: "自检通过" }),
        emit: async () => ({ log: "输出成品" }),
      }),
      writeArtifact,
      judge: noJudge,
    });

    const result = await worker.runOnce();

    expect(result.status).toBe("failed");
    expect(run.stages[3].status).toBe("failed");
    expect(memory.artifacts).toHaveLength(0);
  });

  it("阶段日志在写库前压成一行并截断", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: stageHandlers({
        read: async () => ({ log: `第一行\n第二行${"补".repeat(400)}` }),
        compose: async () => ({ log: "贴图合成完成", image: PNG }),
        selfcheck: async () => ({ log: "自检通过" }),
        emit: async () => ({ log: "输出成品", image: PNG }),
      }),
      writeArtifact,
      judge: noJudge,
    });

    await worker.runOnce();

    const log = run.stages[0].log ?? "";
    expect(log).not.toContain("\n");
    expect(log.length).toBeLessThanOrEqual(120);
  });

  it("队列空时这一轮什么也不做", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    memory.enqueue(null as unknown as MemoryRun);
    memory.store.claimNextRun = async () => null;

    const worker = createPipelineWorker({
      store: memory.store,
      handlers: happyHandlers(),
      writeArtifact,
      judge: noJudge,
    });

    expect(await worker.runOnce()).toEqual({ ran: false });
  });

  it("重启恢复把残留的执行改判为失败", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const recovered: unknown[] = [];
    memory.store.failInterrupted = async (error) => {
      recovered.push(error);
      run.status = "failed";
      return 1;
    };

    const worker = createPipelineWorker({
      store: memory.store,
      handlers: happyHandlers(),
      writeArtifact,
      judge: noJudge,
    });

    expect(await worker.recover()).toBe(1);
    expect(run.status).toBe("failed");
    expect(recovered[0]).toMatchObject({ code: "PIPELINE_INTERRUPTED" });
  });

  it("AC-05-1 成品图落盘后按用途判定一次，判定拿到本轮成品图", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const judged: JudgeHookInput[] = [];
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: happyHandlers(),
      writeArtifact,
      judge: async (input) => {
        judged.push(input);
        memory.calls.push("judge");
      },
    });

    const result = await worker.runOnce();

    expect(result).toEqual({ ran: true, runId: "run-1", status: "done" });
    expect(judged).toEqual([
      { runId: "run-1", attempt: 1, purpose: "compose", image: PNG, seam: null },
    ]);
    // 判定发生在成品图落盘之后、执行改判完成之前。
    expect(memory.calls.slice(-3)).toEqual(["done:emit", "judge", "run:done"]);
    expect(memory.artifacts).toHaveLength(1);
  });

  it("判定失败不改执行结果，成品图照旧交付", async () => {
    const run = memoryRun();
    const memory = createMemoryStore(run);
    const worker = createPipelineWorker({
      store: memory.store,
      handlers: happyHandlers(),
      writeArtifact,
      judge: async () => {
        throw new Error("视觉网关连不上");
      },
    });

    const result = await worker.runOnce();

    expect(result.status).toBe("done");
    expect(run.status).toBe("done");
    expect(memory.taskStatuses).toEqual(["running", "review"]);
    expect(memory.artifacts).toHaveLength(1);
  });
});
