import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import sharp from "sharp";
import { ensureAccount, loginInBrowser } from "./support/auth";

/**
 * 校验与评审的端到端验收（MKACG-1074 / PRD AC-05-1 ~ AC-05-8）。
 *
 * 视觉理解是真的走 HTTP：本文件起一个满足 magpie MCP 形状的桩服务，按调用次序脚本化回话，
 * 再把它配成视觉角色的网关。于是「一轮未通过 → 按建议重做 → 五项全通过」整条链路
 * （执行 → 落盘 → 自检 → 评审 → 重做 → 再判定）跑的都是线上的那条代码，没有测试专用分支。
 *
 * 接缝落差在 mock 出图上恒为 0（纯色），所以四方连续里交给它的两项一定通过；
 * 这件事本身也要断言：没有视觉能力时它照样算、照样落库（PRD MUST NOT 3）。
 */

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? "./data/uploads");
const TERMINAL_STATUSES = new Set(["done", "failed"]);

interface RunBody {
  id: string;
  taskId: string;
  attempt: number;
  status: string;
  artifact: { id: string; url: string } | null;
}

interface CheckBody {
  key: string;
  name: string;
  passed: boolean | null;
  reason: string | null;
}

interface ValidationBody {
  taskId: string;
  purpose: string;
  status: string;
  run: { id: string; attempt: number; status: string } | null;
  checks: CheckBody[];
  seam: { ratio: number; threshold: number; passed: boolean; display: string } | null;
  reviews: { severity: string; direction: string | null; body: string; mode: string }[];
  summary: { passed: number; failed: number; undetermined: number; allPassed: boolean };
  message: string | null;
  judgeFailure: string | null;
  allPassed: boolean;
  needsDecision: boolean;
}

async function withDb<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("e2e 需要 DATABASE_URL");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** 夹具：一张图案源图 + 一条四方连续任务（这个用途只要图案源图一格）。 */
async function seedSeamlessTask(
  material: string,
  options: { outputSize?: string; ratio?: string } = {},
): Promise<string> {
  const outputSize = options.outputSize ?? "1024x1024";
  const ratio = options.ratio ?? "1:1";
  const taskId = randomUUID();
  const assetId = randomUUID();
  const storageKey = `assets/e2e-${assetId}`;

  const target = path.resolve(UPLOAD_DIR, storageKey);
  await mkdir(path.dirname(target), { recursive: true });
  const bytes = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 120, g: 90, b: 60 } },
  })
    .png()
    .toBuffer();
  await writeFile(target, bytes);

  await withDb(async (client) => {
    await client.query(
      `INSERT INTO "asset" (id, name, kind, file_name, storage_key, mime_type, size)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [assetId, "四方连续纹样", "motif", "e2e-motif.png", storageKey, "image/png", bytes.byteLength],
    );
    await client.query(
      `INSERT INTO "task"
         (id, title, purpose, status, ratio, material, output_size, scene_style, unify_light, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())`,
      [taskId, "四方连续纹样", "seamless", "draft", ratio, material, outputSize, null, true],
    );
    await client.query(`INSERT INTO "task_asset" (task_id, role, asset_id) VALUES ($1, $2, $3)`, [
      taskId,
      "motif",
      assetId,
    ]);
  });

  return taskId;
}

async function latestRun(request: APIRequestContext, taskId: string): Promise<RunBody> {
  const response = await request.get(`/api/tasks/${taskId}/runs`);
  expect(response.status(), "读执行历史").toBe(200);
  const body = (await response.json()) as { data: { runs: RunBody[] } };
  expect(body.data.runs.length, "任务应当有执行记录").toBeGreaterThan(0);
  return body.data.runs[0]!;
}

async function watchRun(
  request: APIRequestContext,
  taskId: string,
  expectedAttempt: number,
  options: { timeoutMs?: number } = {},
): Promise<RunBody> {
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);

  while (Date.now() < deadline) {
    const run = await latestRun(request, taskId);
    if (run.attempt === expectedAttempt && TERMINAL_STATUSES.has(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`第 ${expectedAttempt} 次执行没有在预期时间内结束`);
}

async function readValidation(request: APIRequestContext, taskId: string): Promise<ValidationBody> {
  const response = await request.get(`/api/tasks/${taskId}/validation`);
  expect(response.status(), "读校验结果").toBe(200);
  return ((await response.json()) as { data: ValidationBody }).data;
}

const passAll = JSON.stringify({
  checks: [
    { key: "texture-even", passed: true, reason: "" },
    { key: "no-fragment", passed: true, reason: "" },
    { key: "pattern-scale", passed: true, reason: "" },
  ],
});

const failTwo = JSON.stringify({
  checks: [
    { key: "texture-even", passed: false, reason: "右上角肌理明显稀于左下角" },
    { key: "no-fragment", passed: true, reason: "" },
    { key: "pattern-scale", passed: false, reason: "花纹偏大，平铺后一朵花占四分之一" },
  ],
});

const reviewsOnce = JSON.stringify({
  reviews: [
    { severity: "high", direction: "肌理轻重", body: "右上角肌理被抹平，平铺后能看出重复" },
    { severity: "suggest", direction: "图案大小", body: "花纹缩小一号更耐看" },
  ],
});

const reviewsPass = JSON.stringify({ reviews: [{ severity: "pass", direction: "", body: "整体可用" }] });

/** 桩脚本的一项：回一段文字结论；或回一个 HTTP 错误，模拟上游不可用。 */
type StubReply = string | { httpStatus: number };

interface StubVision {
  baseUrl: string;
  calls: string[];
  images: string[];
  close(): Promise<void>;
}

/**
 * 按调用次序回话的 magpie MCP 桩：`initialize` 照常握手，`tools/call` 依次交出
 * 自检结论、评审意见、第二轮自检结论、第二轮评审意见。
 */
async function startStubVision(
  script: StubReply[] = [failTwo, reviewsOnce, passAll, reviewsPass],
): Promise<StubVision> {
  const queue = [...script];
  const calls: string[] = [];
  const images: string[] = [];

  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id?: number | string;
        method?: string;
        params?: { name?: string; arguments?: { prompt?: string; image?: string } };
      };

      response.setHeader("content-type", "application/json");

      if (payload.method === "initialize") {
        response.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "stub-vision", version: "0.0.0" },
            },
          }),
        );
        return;
      }

      if (payload.method === "tools/call") {
        calls.push(payload.params?.arguments?.prompt ?? "");
        images.push(payload.params?.arguments?.image ?? "");
        const next = queue.shift() ?? passAll;
        if (typeof next !== "string") {
          response.statusCode = next.httpStatus;
          response.end("");
          return;
        }
        const text = next;
        response.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            result: { content: [{ type: "text", text }], isError: false },
          }),
        );
        return;
      }

      response.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id, result: {} }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("桩服务没有拿到端口");

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    calls,
    images,
    close: () =>
      new Promise<void>((resolve) => {
        // 应用侧会保持连接，先断开再关，避免收尾挂住。
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}


/**
 * 让「没有视觉能力」成为这个用例自己造出来的前提，而不是捡前面用例剩下的状态：
 * 网关被 Agent 绑着时删除会被拒（GATEWAY_IN_USE），所以先全部解绑再删。
 * 先前的用例（如 `settings.spec.ts`）可能已经把视觉网关绑给视觉评审 Agent。
 */
async function clearVisionGateway(request: APIRequestContext): Promise<void> {
  for (const role of ["image_creator", "vision_reviewer", "copy"]) {
    const unbound = await request.patch(`/api/agents/${role}`, { data: { gatewayId: null } });
    expect(unbound.status(), `解绑 ${role}`).toBe(200);
  }

  const removed = await request.delete("/api/gateways/vision");
  expect([200, 404], "清掉视觉网关（没配过也算清掉）").toContain(removed.status());
}

test.beforeEach(async ({ request }) => {
  await ensureAccount(request);
});

test("AC-05-1 AC-05-6 一轮未通过 → 按建议重做 → 五项全通过，两次记录都留着", async ({ request }) => {
  const stub = await startStubVision();
  try {
    const configured = await request.put("/api/gateways/vision", {
      data: { name: "e2e 视觉理解", baseUrl: stub.baseUrl, apiKey: "e2e-vision-key" },
    });
    expect(configured.status(), "配置视觉网关").toBe(200);

    const taskId = await seedSeamlessTask("亚麻");

    expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
    const first = await watchRun(request, taskId, 1);
    expect(first.status).toBe("done");
    expect(first.artifact, "成品图应当落盘").not.toBeNull();

    const firstView = await readValidation(request, taskId);
    // 五项按用途顺序排列，项名逐字来自 PRD §8.1。
    expect(firstView.checks.map((check) => check.name)).toEqual([
      "接缝连续",
      "肌理均匀",
      "无突兀碎块",
      "图案比例",
      "四方连续达标",
    ]);
    // AC-05-1：每项都有可判定的结论；未通过的项带具体原因。
    expect(firstView.checks.map((check) => check.passed)).toEqual([true, false, true, false, true]);
    expect(firstView.checks[1]!.reason).toBe("右上角肌理明显稀于左下角");
    expect(firstView.checks[0]!.reason).toBeNull();
    expect(firstView.allPassed).toBe(false);
    expect(firstView.needsDecision).toBe(true);
    expect(firstView.summary).toEqual({ passed: 3, failed: 2, undetermined: 0, allPassed: false });

    // 接缝落差照算：mock 出图是纯色，落差 0，阈值 1.3。
    expect(firstView.seam).toMatchObject({ ratio: 0, threshold: 1.3, passed: true });
    expect(firstView.seam!.display).toBe("原始输出接缝落差 0.00 · 阈值 1.3 · 通过");

    // AC-05-5：评审给意见，高严重度排最前。
    expect(firstView.reviews.map((review) => review.severity)).toEqual(["high", "suggest"]);
    expect(firstView.reviews[0]!.body).toContain("右上角肌理被抹平");
    // 自检与评审是两次独立调用、两张表（PRD MUST NOT 4）。
    expect(stub.calls).toHaveLength(2);
    expect(stub.calls[0]).toContain("checks");
    expect(stub.calls[1]).toContain("reviews");

    // AC-3：按建议重做沿用同一个发起执行的接口，带上调方向。
    const rework = await request.post(`/api/tasks/${taskId}/runs`, {
      data: { directions: ["肌理轻重", "图案大小"], note: "右侧更明显" },
    });
    expect(rework.status(), "按建议重做").toBe(202);
    const reworkBody = (await rework.json()) as { data: { run: RunBody; requestReviewId: string } };
    expect(reworkBody.data.run.attempt).toBe(2);
    expect(reworkBody.data.requestReviewId).toBeTruthy();

    const second = await watchRun(request, taskId, 2);
    expect(second.status).toBe("done");

    const secondView = await readValidation(request, taskId);
    expect(secondView.run).toMatchObject({ id: second.id, attempt: 2 });
    expect(secondView.checks.map((check) => check.passed)).toEqual([true, true, true, true, true]);
    expect(secondView.allPassed).toBe(true);
    expect(secondView.needsDecision).toBe(false);
    // AC-05-6：重做后全通过才给这句文案。
    expect(secondView.message).toBe("已按建议重做，自检全部通过");
    expect(secondView.reviews.map((review) => review.severity)).toEqual(["pass"]);

    // 历史两条执行，旧结论不被覆盖（PRD MUST 6）。
    const runsResponse = await request.get(`/api/tasks/${taskId}/runs`);
    const runs = ((await runsResponse.json()) as { data: { runs: RunBody[] } }).data.runs;
    expect(runs.map((run) => run.attempt)).toEqual([2, 1]);

    const kept = await withDb(async (client) => {
      const checks = await client.query<{ key: string; passed: boolean; reason: string | null }>(
        `SELECT key, passed, reason FROM "check_result" WHERE run_id = $1 ORDER BY key`,
        [first.id],
      );
      const reviews = await client.query<{ mode: string; severity: string; body: string }>(
        `SELECT mode, severity, body FROM "review" WHERE run_id = $1 ORDER BY created_at`,
        [first.id],
      );
      return { checks: checks.rows, reviews: reviews.rows };
    });
    expect(kept.checks).toHaveLength(5);
    expect(kept.checks.find((row) => row.key === "texture-even")?.passed).toBe(false);
    // 重做的原因记在旧执行上：一条人工行写下方向与补充说明。
    const requestReview = kept.reviews.find((row) => row.mode === "manual");
    expect(requestReview?.body.split("\n")).toEqual([
      "按建议重做",
      "调整方向：肌理轻重、图案大小",
      "其它调整意见：右侧更明显",
    ]);
  } finally {
    await stub.close();
  }
});

test("AC-05-8 没有视觉能力时五项显示未判定，接缝落差照算", async ({ request }) => {
  // 自造「没有视觉能力」的前提，不依赖前序用例留下的全局状态。
  await clearVisionGateway(request);

  const taskId = await seedSeamlessTask("亚麻");
  expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
  const run = await watchRun(request, taskId, 1);
  expect(run.status).toBe("done");

  const view = await readValidation(request, taskId);

  // 不编造通过：没有判定就是未判定，也就不能「通过并完成」。
  expect(view.checks.every((check) => check.passed === null)).toBe(true);
  expect(view.summary).toEqual({ passed: 0, failed: 0, undetermined: 5, allPassed: false });
  expect(view.allPassed).toBe(false);
  expect(view.message).toBeNull();
  // MUST NOT 3：接缝落差是算出来的，不受视觉能力影响。
  expect(view.seam).toMatchObject({ passed: true, threshold: 1.3 });

  const stored = await withDb(async (client) => {
    const result = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM "seam_result" WHERE run_id = $1`,
      [run.id],
    );
    return result.rows[0]?.count;
  });
  expect(stored).toBe("1");
});

test("AC-05-3 仍有未通过项时点「仍然通过」：任务完成并留下人工结论", async ({ request }) => {
  const stub = await startStubVision();
  /** 这条用例种的任务会变成 done 并排上文案生成，收尾要清掉，否则同库顺序跑的空态用例读脏。 */
  let planted: string | null = null;
  try {
    expect(
      (
        await request.put("/api/gateways/vision", {
          data: { name: "e2e 视觉理解", baseUrl: stub.baseUrl, apiKey: "e2e-vision-key" },
        })
      ).status(),
    ).toBe(200);

    const taskId = await seedSeamlessTask("亚麻");
    planted = taskId;
    expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
    const run = await watchRun(request, taskId, 1);

    const approved = await request.post(`/api/tasks/${taskId}/approve`, {
      data: { note: "客户赶时间，先交付" },
    });
    expect(approved.status(), "仍然通过").toBe(200);
    const body = (await approved.json()) as {
      data: { status: string; reviewId: string | null; summary: { allPassed: boolean } };
    };
    expect(body.data.status).toBe("done");
    expect(body.data.summary.allPassed).toBe(false);
    expect(body.data.reviewId).toBeTruthy();

    const view = await readValidation(request, taskId);
    expect(view.status).toBe("done");
    // 人工结论是另加的一行，自检结论一个字都没改。
    const manual = view.reviews.find((review) => review.mode === "manual");
    expect(manual?.body.split("\n")[0]).toBe("用户仍然通过");
    expect(manual?.body).toContain("未通过项：肌理均匀（右上角肌理明显稀于左下角）；图案比例（花纹偏大");
    expect(manual?.body).toContain("补充说明：客户赶时间，先交付");
    expect(view.checks.map((check) => check.passed)).toEqual([true, false, true, false, true]);
    expect(view.allPassed).toBe(false);

    const kept = await withDb(async (client) => {
      const result = await client.query<{ status: string }>(
        `SELECT status FROM "task" WHERE id = $1`,
        [taskId],
      );
      const checks = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM "check_result" WHERE run_id = $1`,
        [run.id],
      );
      return { status: result.rows[0]?.status, checks: checks.rows[0]?.count };
    });
    expect(kept.status).toBe("done");
    expect(kept.checks).toBe("5");
  } finally {
    // 「仍然通过」会在 approve 里排一次文案生成（AC-04-1）；任务和文案都留着的话，
    // 同库顺序跑的 workbench AC-2-1（文案页空态）会读到这条文案而失败。
    if (planted) await request.delete(`/api/tasks/${planted}`);
    await stub.close();
  }
});

test("AC-3 8K 任务的五项自检在视觉网关下全部判定完成，送审图压到 ≤1536 的 JPEG", async ({
  request,
}) => {
  const stub = await startStubVision([passAll, reviewsPass]);
  try {
    expect(
      (
        await request.put("/api/gateways/vision", {
          data: { name: "e2e 视觉理解", baseUrl: stub.baseUrl, apiKey: "e2e-vision-key" },
        })
      ).status(),
      "配置视觉网关",
    ).toBe(200);

    const taskId = await seedSeamlessTask("亚麻", { outputSize: "8K", ratio: "4:3" });
    expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
    const run = await watchRun(request, taskId, 1, { timeoutMs: 90_000 });
    expect(run.status).toBe("done");
    expect(run.artifact, "成品图应当落盘").not.toBeNull();

    // 这一轮确实产出了 8K 成品图。
    const artifact = await request.get(run.artifact!.url);
    expect(artifact.status(), "取回成品图").toBe(200);
    const artifactMeta = await sharp(await artifact.body()).metadata();
    expect([artifactMeta.width, artifactMeta.height]).toEqual([8192, 6144]);

    const view = await readValidation(request, taskId);
    expect(view.checks.map((check) => check.passed)).toEqual([true, true, true, true, true]);
    expect(view.summary).toEqual({ passed: 5, failed: 0, undetermined: 0, allPassed: true });
    expect(view.judgeFailure).toBeNull();

    // 自检与评审两次调用送的都是压过的 JPEG，长边不超过 1536。
    expect(stub.calls).toHaveLength(2);
    expect(stub.images).toHaveLength(2);
    for (const image of stub.images) {
      expect(image.startsWith("data:image/jpeg;base64,")).toBe(true);
      const meta = await sharp(Buffer.from(image.slice(image.indexOf(",") + 1), "base64")).metadata();
      expect(meta.format).toBe("jpeg");
      expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(1536);
      expect([meta.width, meta.height]).toEqual([1536, 1152]);
    }
  } finally {
    await stub.close();
  }
});

test("AC-3 判定失败时任务详情显示失败原因，不再只有「未判定」", async ({ page, request }) => {
  const stub = await startStubVision([{ httpStatus: 502 }]);
  let planted: string | null = null;
  try {
    expect(
      (
        await request.put("/api/gateways/vision", {
          data: { name: "e2e 视觉理解", baseUrl: stub.baseUrl, apiKey: "e2e-vision-key" },
        })
      ).status(),
      "配置视觉网关",
    ).toBe(200);

    const taskId = await seedSeamlessTask("亚麻");
    planted = taskId;
    expect((await request.post(`/api/tasks/${taskId}/runs`)).status()).toBe(202);
    const run = await watchRun(request, taskId, 1);
    expect(run.status, "判定失败不改执行结果").toBe("done");

    const failure = "自检判定失败：图片理解网关暂时不可用，请稍后重试";
    const view = await readValidation(request, taskId);
    expect(view.judgeFailure).toBe(failure);
    // 判定在自检这一步就断了：五项都没落库，全是未判定；接缝落差照算照存。
    expect(view.checks.every((check) => check.passed === null)).toBe(true);
    expect(view.seam).toMatchObject({ passed: true, threshold: 1.3 });

    await loginInBrowser(page);
    await page.goto(`/tasks/${taskId}`);
    await expect(page.getByTestId("checks-panel")).toBeVisible();
    await expect(page.getByTestId("judge-failure")).toHaveText(failure);
    await expect(page.getByTestId("check-state-texture-even")).toHaveText("未判定");
  } finally {
    if (planted) await request.delete(`/api/tasks/${planted}`);
    await stub.close();
  }
});
