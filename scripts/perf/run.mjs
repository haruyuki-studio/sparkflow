#!/usr/bin/env node
/**
 * 性能基准脚本：在本机自起一套临时 mock 环境（临时 PostgreSQL 容器 + 临时应用进程），
 * 在 `GENERATION_ADAPTER=mock` 下采样接口性能与页面性能，打印结果表与 PERF-JSON，结束后清理。
 *
 * 用法：在仓库根执行 `node scripts/perf/run.mjs`。
 * 环境变量与指标口径见 `docs/perf.md`；纯计算在 `./metrics.mjs`。
 */
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import {
  METRIC_DEFS,
  appEnvOf,
  isLoopbackBaseUrl,
  p95,
  renderPerfJson,
  renderTable,
  round,
  shanghaiDate,
  verdictOf,
  vmRssMiB,
} from "./metrics.mjs";

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURES_DIR = path.join(REPO_ROOT, "scripts", "perf", "fixtures");
const PG_IMAGE = "postgres:17-alpine";
const PG_USER = "sparkflow";
const PG_PASSWORD = "sparkflow";
const PG_DB = "sparkflow";
const DEFAULT_API_SAMPLES = "20";
// 页面采样至少 20 次：p95 取第 ceil(0.95×n) 个，n=10 时正好是最大值，
// 单个抖动样本就会把指标抬高；n=20 时取的是次大值，和接口采样保持一致。
const DEFAULT_PAGE_SAMPLES = "20";

/** 收到 SIGINT/SIGTERM 后置真：主流程的后续错误不再打印，交给信号清理收尾。 */
let aborted = false;

/** HTTP 响应不是 2xx（或被弹回登录页）时抛这个，对应指标判 fail 而不是 skipped。 */
class HttpError extends Error {
  constructor(message) {
    super(message);
    this.name = "HttpError";
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function envOf(name, fallback) {
  const value = process.env[name];
  return value && value.trim() !== "" ? value.trim() : fallback;
}

function sampleCountOf(name, fallback) {
  const raw = envOf(name, fallback);
  const count = Number.parseInt(raw, 10);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`${name} 需要是正整数：${raw}`);
  }
  return count;
}

async function run(command, args, options = {}) {
  try {
    const result = await execFileAsync(command, args, { maxBuffer: 16 * 1024 * 1024, ...options });
    return result.stdout;
  } catch (error) {
    const detail = [error?.stderr, error?.stdout]
      .filter(Boolean)
      .join("\n")
      .trim() || String(error?.message ?? error);
    throw new Error(`${command} ${args.join(" ")} 失败：${detail.split("\n").slice(-20).join("\n")}`);
  }
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => (port ? resolve(port) : reject(new Error("取不到空闲端口"))));
    });
  });
}

async function startPostgres(name, port) {
  await run("docker", [
    "run",
    "--rm",
    "-d",
    "--name",
    name,
    "-e",
    `POSTGRES_USER=${PG_USER}`,
    "-e",
    `POSTGRES_PASSWORD=${PG_PASSWORD}`,
    "-e",
    `POSTGRES_DB=${PG_DB}`,
    "-p",
    `127.0.0.1:${port}:5432`,
    PG_IMAGE,
  ]);

  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      // 走容器内 TCP 做真实查询：镜像初始化阶段临时服务只开 unix socket，
      // 此时 pg_isready 已经返回 0，但业务库还不存在、TCP 也连不上。
      await run(
        "docker",
        [
          "exec",
          "-e",
          `PGPASSWORD=${PG_PASSWORD}`,
          name,
          "psql",
          "-h",
          "127.0.0.1",
          "-p",
          "5432",
          "-U",
          PG_USER,
          "-d",
          PG_DB,
          "-tAc",
          "select 1",
        ],
        { timeout: 5_000 },
      );
      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(`PostgreSQL 没有在 60 秒内就绪：${error.message}`);
      }
      await sleep(500);
    }
  }
}

async function startApp({ logPath, env, port }) {
  const handle = await open(logPath, "w");
  let child;
  try {
    child = spawn("pnpm", ["start", "--port", String(port), "-H", "127.0.0.1"], {
      cwd: REPO_ROOT,
      env,
      detached: true,
      stdio: ["ignore", handle.fd, handle.fd],
    });
  } finally {
    await handle.close();
  }
  if (!child.pid) throw new Error("应用进程没有启动起来");
  child.on("error", () => {});
  return child;
}

async function stopApp(child) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    // 已经退出
  }
  await Promise.race([once(child, "exit"), sleep(5_000)]);
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // 已经退出
  }
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const response = await fetch(new URL("/api/health", baseUrl));
      await response.arrayBuffer().catch(() => {});
      if (response.ok) return;
    } catch {
      // 还没起来
    }
    if (Date.now() > deadline) {
      throw new Error(`应用没有在 60 秒内就绪：${baseUrl}/api/health`);
    }
    await sleep(500);
  }
}

async function apiJson(baseUrl, pathname, options = {}) {
  const response = await fetch(new URL(pathname, baseUrl), options);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${options.method ?? "GET"} ${pathname}：${text.slice(0, 200)}`);
  }
  return text === "" ? {} : JSON.parse(text);
}

/** 注册首个账号：邮箱与口令由脚本随机生成，不读本地凭据文件，也不打印口令。 */
async function registerAccount(baseUrl) {
  const email = `perf-${randomBytes(6).toString("hex")}@example.com`;
  const password = randomBytes(18).toString("base64url");
  const response = await fetch(new URL("/api/auth/register", baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, name: "性能基准", password }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`注册账号失败 HTTP ${response.status}：${body.slice(0, 200)}`);
  }
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .filter(Boolean)
    .join("; ");
  await response.arrayBuffer().catch(() => {});
  if (cookie === "") throw new Error("注册成功但响应没有 Set-Cookie");
  return { cookie };
}

function cookiePair(cookie) {
  const pair = cookie.split(";")[0] ?? "";
  const index = pair.indexOf("=");
  if (index <= 0) throw new Error("会话 Cookie 格式不对");
  return { name: pair.slice(0, index), value: pair.slice(index + 1) };
}

async function uploadAsset(baseUrl, cookie, { file, name, kind }) {
  const bytes = await readFile(path.join(FIXTURES_DIR, file));
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "image/png" }), file);
  form.append("name", name);
  form.append("kind", kind);
  const body = await apiJson(baseUrl, "/api/assets", {
    method: "POST",
    headers: { cookie },
    body: form,
  });
  return body.data.asset;
}

async function createTask(baseUrl, cookie, input) {
  const body = await apiJson(baseUrl, "/api/tasks", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return body.data.task;
}

/** 发起执行并轮询到执行结束（done 才返回，failed 直接抛错）。 */
async function runTask(baseUrl, cookie, taskId) {
  const runsPath = `/api/tasks/${encodeURIComponent(taskId)}/runs`;
  await apiJson(baseUrl, runsPath, { method: "POST", headers: { cookie } });

  const deadline = Date.now() + 120_000;
  for (;;) {
    const body = await apiJson(baseUrl, runsPath, { headers: { cookie } });
    const run = body.data?.runs?.[0];
    if (!run) throw new Error(`种子任务 ${taskId} 没有执行记录`);
    if (run.status === "done") return run;
    if (run.status === "failed") {
      throw new Error(`种子任务 ${taskId} 执行失败：${JSON.stringify(run).slice(0, 200)}`);
    }
    if (Date.now() > deadline) {
      throw new Error(`种子任务 ${taskId} 的执行没有在 120 秒内完成`);
    }
    await sleep(250);
  }
}

/** 等任务从 running 落定到 review / done / failed。 */
async function waitTaskSettled(baseUrl, cookie, taskId) {
  const taskPath = `/api/tasks/${encodeURIComponent(taskId)}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    const body = await apiJson(baseUrl, taskPath, { headers: { cookie } });
    const task = body.data?.task;
    if (!task) throw new Error(`读不到种子任务 ${taskId}`);
    if (["review", "done", "failed"].includes(task.status)) return task;
    if (Date.now() > deadline) {
      throw new Error(`种子任务 ${taskId} 没有在 60 秒内落定`);
    }
    await sleep(250);
  }
}

/** 造一套种子数据：3 张素材、2 个跑完的任务（review / done 各一）、1 个草稿任务。 */
async function seed(baseUrl, cookie) {
  const motif = await uploadAsset(baseUrl, cookie, {
    file: "motif.png",
    name: "性能基准图案源图",
    kind: "motif",
  });
  const scene = await uploadAsset(baseUrl, cookie, {
    file: "scene.png",
    name: "性能基准场景底图",
    kind: "scene",
  });
  const white = await uploadAsset(baseUrl, cookie, {
    file: "white.png",
    name: "性能基准白底底图",
    kind: "white",
  });

  const seamless = await createTask(baseUrl, cookie, {
    purpose: "seamless",
    assetIds: [{ role: "motif", assetId: motif.id }],
    ratio: "4:3",
    material: "TPU",
    outputSize: "4K",
    unifyLight: true,
  });
  await runTask(baseUrl, cookie, seamless.id);
  await waitTaskSettled(baseUrl, cookie, seamless.id);

  const whiteTask = await createTask(baseUrl, cookie, {
    purpose: "white",
    assetIds: [{ role: "white", assetId: white.id }],
    ratio: "4:3",
    material: "TPU",
    outputSize: "4K",
    unifyLight: true,
  });
  await runTask(baseUrl, cookie, whiteTask.id);
  await waitTaskSettled(baseUrl, cookie, whiteTask.id);
  await apiJson(baseUrl, `/api/tasks/${encodeURIComponent(whiteTask.id)}/approve`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  });

  await createTask(baseUrl, cookie, {
    purpose: "compose",
    assetIds: [
      { role: "motif", assetId: motif.id },
      { role: "scene", assetId: scene.id },
    ],
    ratio: "4:3",
    material: "TPU",
    outputSize: "4K",
    sceneStyle: "奶油原木",
    unifyLight: true,
  });

  return { mainTaskId: seamless.id };
}

/** 一次带 Cookie 的 GET，读完整个响应体。 */
async function request(url, cookie) {
  const response = await fetch(url, { headers: { cookie } });
  const body = await response.arrayBuffer();
  return { ok: response.ok, status: response.status, finalUrl: response.url };
}

function assertOk(result, url) {
  if (!result.ok) {
    throw new HttpError(`HTTP ${result.status}：${new URL(url).pathname}`);
  }
  if (result.finalUrl && new URL(result.finalUrl).pathname === "/login") {
    throw new HttpError(`被重定向到 /login：${new URL(url).pathname}`);
  }
}

/** 接口性能：预热 1 次后串行采样 samples 次，返回 p95（毫秒）。 */
async function measureApiP95(url, cookie, samples) {
  assertOk(await request(url, cookie), url);
  const durations = [];
  for (let index = 0; index < samples; index += 1) {
    const started = performance.now();
    const result = await request(url, cookie);
    const elapsed = performance.now() - started;
    assertOk(result, url);
    durations.push(elapsed);
  }
  return p95(durations);
}

/** 页面性能：预热 1 次并等网络空闲后串行采样 samples 次，取 navigation 的 loadEventEnd（毫秒）。 */
async function measurePageP95(context, baseUrl, pathname, samples) {
  const page = await context.newPage();
  try {
    const loadOnce = async () => {
      const response = await page.goto(new URL(pathname, baseUrl).href, {
        waitUntil: "load",
        timeout: 30_000,
      });
      if (!response || !response.ok()) {
        throw new HttpError(`HTTP ${response?.status() ?? "无响应"}：${pathname}`);
      }
      if (pathname !== "/login" && new URL(page.url()).pathname === "/login") {
        throw new HttpError(`被重定向到 /login：${pathname}`);
      }
      const ms = await page.evaluate(() => {
        const entry = performance.getEntriesByType("navigation")[0];
        return entry ? entry.loadEventEnd : 0;
      });
      if (!Number.isFinite(ms) || ms <= 0) {
        throw new HttpError(`读不到 loadEventEnd：${pathname}`);
      }
      return ms;
    };

    await loadOnce();
    // 预热只等到 load，背景缩略图（`?w=` 走 sharp）可能在 load 之后才请求完；
    // 等网络空闲让这轮缩略处理落定，避免它抢占第一批样本的服务端 CPU。
    await page.waitForLoadState("networkidle");
    const durations = [];
    for (let index = 0; index < samples; index += 1) {
      durations.push(await loadOnce());
    }
    return p95(durations);
  } finally {
    await page.close();
  }
}

/** 应用进程树的常驻内存之和（MiB）：读 `/proc/<pid>/status` 的 VmRSS，顺着 PPid 汇总子进程。 */
async function processTreeRssMiB(rootPid) {
  let entries;
  try {
    entries = await readdir("/proc");
  } catch {
    return null;
  }

  const info = new Map();
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const status = await readFile(`/proc/${entry}/status`, "utf8");
      const ppid = Number(/^PPid:\s+(\d+)/m.exec(status)?.[1] ?? 0);
      info.set(Number(entry), { ppid, rss: vmRssMiB(status) ?? 0 });
    } catch {
      // 进程可能在扫描期间退出
    }
  }
  if (!info.has(rootPid)) return null;

  let total = 0;
  const seen = new Set();
  const stack = [rootPid];
  while (stack.length > 0) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    total += info.get(pid)?.rss ?? 0;
    for (const [childPid, meta] of info) {
      if (meta.ppid === pid) stack.push(childPid);
    }
  }
  return total;
}

async function main() {
  const apiSamples = sampleCountOf("PERF_SAMPLES", DEFAULT_API_SAMPLES);
  const pageSamples = sampleCountOf("PERF_PAGE_SAMPLES", DEFAULT_PAGE_SAMPLES);

  const runDir = path.join(os.homedir(), ".cache", "mkacg-perf", `run-${Date.now()}`);
  await mkdir(runDir, { recursive: true });
  let containerName = null;
  let appChild = null;
  let browser = null;
  let cleanupPromise = null;

  const cleanup = () =>
    (cleanupPromise ??= (async () => {
      if (browser) {
        await browser.close().catch(() => {});
        browser = null;
      }
      await stopApp(appChild);
      appChild = null;
      if (containerName) {
        await run("docker", ["rm", "-f", containerName]).catch(() => {});
        containerName = null;
      }
      await rm(runDir, { recursive: true, force: true }).catch(() => {});
    })());

  const onSignal = (signal) => {
    aborted = true;
    cleanup().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    const pgPort = await freePort();
    const appPort = await freePort();
    containerName = `mkacg-perf-pg-${process.pid}`;
    const baseUrl = `http://127.0.0.1:${appPort}`;
    if (!isLoopbackBaseUrl(baseUrl)) {
      throw new Error(`被测地址必须是本机临时端口：${baseUrl}`);
    }

    const databaseUrl = `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${pgPort}/${PG_DB}`;
    const authSecret = randomBytes(48).toString("base64");

    await startPostgres(containerName, pgPort);

    await run("pnpm", ["db:deploy"], {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      timeout: 120_000,
    });

    await run("pnpm", ["build"], { cwd: REPO_ROOT, timeout: 300_000 });

    appChild = await startApp({
      logPath: path.join(runDir, "app.log"),
      env: appEnvOf({
        baseEnv: process.env,
        authSecret,
        databaseUrl,
        uploadDir: runDir,
      }),
      port: appPort,
    });
    await waitForHealth(baseUrl);

    const { cookie } = await registerAccount(baseUrl);
    const { mainTaskId } = await seed(baseUrl, cookie);

    const defs = new Map(METRIC_DEFS.map((def) => [def.id, def]));
    const results = new Map();
    const settle = (id, value) => {
      const def = defs.get(id);
      results.set(id, { value, result: verdictOf(value, def.threshold, def.op) });
    };
    const skip = (id, reason) => results.set(id, { value: null, result: "skipped", reason });
    const failed = (id, error) => results.set(id, { value: null, result: "fail", reason: error.message });

    const apiTargets = [
      ["A1", "/api/health"],
      ["A2", "/api/workbench"],
      ["A3", "/api/tasks"],
      ["A4", "/api/assets"],
      ["A5", `/api/tasks/${encodeURIComponent(mainTaskId)}`],
      ["A6", `/api/tasks/${encodeURIComponent(mainTaskId)}/validation`],
      ["A7", `/api/tasks/${encodeURIComponent(mainTaskId)}/runs`],
    ];
    for (const [id, pathname] of apiTargets) {
      try {
        settle(id, round(await measureApiP95(new URL(pathname, baseUrl), cookie, apiSamples), 1));
      } catch (error) {
        failed(id, error);
      }
    }

    browser = await chromium.launch();
    const anonymousContext = await browser.newContext();
    try {
      const loginTargets = [["B1", "/login"]];
      for (const [id, pathname] of loginTargets) {
        try {
          settle(id, round(await measurePageP95(anonymousContext, baseUrl, pathname, pageSamples), 1));
        } catch (error) {
          failed(id, error);
        }
      }
    } finally {
      await anonymousContext.close();
    }

    const authedContext = await browser.newContext();
    try {
      await authedContext.addCookies([{ ...cookiePair(cookie), url: baseUrl }]);
      const pageTargets = [
        ["B2", "/workbench"],
        ["B3", "/tasks"],
        ["B4", "/library"],
        ["B5", "/copy"],
        ["B6", "/settings"],
        ["B7", `/tasks/${encodeURIComponent(mainTaskId)}`],
      ];
      for (const [id, pathname] of pageTargets) {
        try {
          settle(id, round(await measurePageP95(authedContext, baseUrl, pathname, pageSamples), 1));
        } catch (error) {
          failed(id, error);
        }
      }
    } finally {
      await authedContext.close();
    }

    await browser.close();
    browser = null;

    const rss = appChild ? await processTreeRssMiB(appChild.pid) : null;
    if (rss === null) skip("D1", "读不到 /proc/<pid>/status 的 VmRSS");
    else settle("D1", round(rss, 0));

    const rows = METRIC_DEFS.map((def) => {
      const outcome = results.get(def.id) ?? { value: null, result: "skipped", reason: "未采集" };
      return { ...def, ...outcome };
    });
    const payload = {
      date: shanghaiDate(new Date()),
      baseUrl,
      metrics: rows.map((row) => ({
        id: row.id,
        value: row.value ?? null,
        unit: row.unit,
        threshold: row.threshold,
        op: row.op,
        result: row.result,
      })),
    };

    console.log(renderTable(rows));
    console.log("");
    console.log(renderPerfJson(payload));
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await cleanup();
  }
}

main().catch((error) => {
  if (aborted) return;
  console.error(`性能基准运行失败：${error.message}`);
  process.exit(1);
});
