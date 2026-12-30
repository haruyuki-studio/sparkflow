#!/usr/bin/env node
/**
 * 性能基准脚本：对着已部署的站点跑一轮只读测量，逐项给出实测值与是否通过。
 *
 * 用法：在仓库根执行 `node scripts/perf/run.mjs`，不需要构建。
 * 环境变量与指标口径见 `docs/perf.md`；纯计算在 `./metrics.mjs`。
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  METRIC_DEFS,
  p95,
  renderPerfJson,
  renderTable,
  round,
  shanghaiDate,
  verdictOf,
} from "./metrics.mjs";

const execFileAsync = promisify(execFile);

const DEFAULT_BASE_URL = "https://sparkflow.mkacg.com";
const DEFAULT_NAMESPACE = "sparkflow";
const DEFAULT_SAMPLES = "20";

/** HTTP 响应不是 2xx（或被弹回登录页）时抛这个，对应指标判 fail 而不是 skipped。 */
class HttpError extends Error {
  constructor(message) {
    super(message);
    this.name = "HttpError";
  }
}

function envOf(name, fallback) {
  const value = process.env[name];
  return value && value.trim() !== "" ? value.trim() : fallback;
}

function baseUrlOf(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`PERF_BASE_URL 不是合法地址：${raw}`);
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function sampleCountOf(raw) {
  const count = Number.parseInt(raw, 10);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`PERF_SAMPLES 需要是正整数：${raw}`);
  }
  return count;
}

/** 登录：读凭据文件，POST /api/auth/login，把 Set-Cookie 的 name=value 拼成后续请求的 Cookie 头。 */
async function loginFromFile(credentialsPath, baseUrl) {
  let credentials;
  try {
    credentials = JSON.parse(await readFile(credentialsPath, "utf8"));
  } catch (error) {
    throw new Error(`读凭据文件失败（${credentialsPath}）：${error.message}`);
  }

  const email = credentials?.email;
  const password = credentials?.["password"];
  if (typeof email !== "string" || email === "" || typeof password !== "string" || password === "") {
    throw new Error(`凭据文件缺少 email 或 password（${credentialsPath}）`);
  }

  let response;
  try {
    response = await fetch(new URL("/api/auth/login", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: password }),
    });
  } catch (error) {
    throw new Error(`登录请求失败：${error.message}`);
  }

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`登录返回 HTTP ${response.status}：${body.slice(0, 200)}`);
  }

  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .filter(Boolean)
    .join("; ");
  await response.arrayBuffer().catch(() => {});
  if (cookie === "") throw new Error("登录成功但响应没有 Set-Cookie");
  return cookie;
}

/** 一次带 Cookie 的 GET，读完整个响应体，返回状态与字节数。 */
async function request(url, cookie) {
  const response = await fetch(url, { headers: { cookie } });
  const body = await response.arrayBuffer();
  return { ok: response.ok, status: response.status, finalUrl: response.url, bytes: body.byteLength };
}

function assertOk(result, url) {
  if (!result.ok) {
    throw new HttpError(`HTTP ${result.status}：${new URL(url).pathname}`);
  }
  if (result.finalUrl && new URL(result.finalUrl).pathname === "/login") {
    throw new HttpError(`被重定向到 /login：${new URL(url).pathname}`);
  }
}

async function fetchJson(url, cookie) {
  const response = await fetch(url, { headers: { cookie } });
  const text = await response.text();
  if (!response.ok) {
    throw new HttpError(`HTTP ${response.status}：${new URL(url).pathname}`);
  }
  return JSON.parse(text);
}

/** 预热 1 次后串行采样 PERF_SAMPLES 次，返回 p95（毫秒）。 */
async function measureP95(url, cookie, samples) {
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

/** 连续测 2 次取较小值，返回秒。 */
async function measureMinOfTwo(url, cookie) {
  const times = [];
  for (let index = 0; index < 2; index += 1) {
    const started = performance.now();
    const result = await request(url, cookie);
    const elapsed = performance.now() - started;
    assertOk(result, url);
    times.push(elapsed / 1000);
  }
  return Math.min(...times);
}

/** 从任务列表里挑出：带成品图的任务（A5/A6/C1/C2/D1）与有 ≥2 张成品图的任务（C3）。 */
async function discoverTargets(baseUrl, cookie) {
  const list = await fetchJson(new URL("/api/tasks", baseUrl), cookie);
  const tasks = list?.data?.tasks ?? [];
  let mainTaskId = null;
  let mainArtifactId = null;
  let longImageTaskId = null;

  for (const task of tasks) {
    const runs = await fetchJson(new URL(`/api/tasks/${encodeURIComponent(task.id)}/runs`, baseUrl), cookie);
    const artifactIds = (runs?.data?.runs ?? [])
      .filter((run) => run.status === "done" && run.artifact?.id)
      .map((run) => run.artifact.id);

    if (artifactIds.length >= 1 && mainTaskId === null) {
      mainTaskId = task.id;
      mainArtifactId = artifactIds[0];
    }
    if (artifactIds.length >= 2 && longImageTaskId === null) {
      longImageTaskId = task.id;
    }
    if (mainTaskId !== null && longImageTaskId !== null) break;
  }

  return { mainTaskId, mainArtifactId, longImageTaskId };
}

/** 下载成品图，字节数 ÷ 耗时（MB/s）。 */
async function measureDownloadThroughput(url, cookie) {
  const started = performance.now();
  const response = await fetch(url, { headers: { cookie } });
  const body = await response.arrayBuffer();
  const seconds = (performance.now() - started) / 1000;
  if (!response.ok) throw new HttpError(`HTTP ${response.status}：${new URL(url).pathname}`);
  if (seconds <= 0) return 0;
  return round(body.byteLength / seconds / (1024 * 1024), 1);
}

/** kubectl 报告的内存字符串（如 `672Mi`、`1Gi`）换算成 MiB；解析不了返回 null。 */
function memoryMiB(text) {
  const match = /^([0-9.]+)(Ki|Mi|Gi|Ti)?$/.exec(text ?? "");
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  switch (match[2]) {
    case "Ki":
      return amount / 1024;
    case "Mi":
      return amount;
    case "Gi":
      return amount * 1024;
    case "Ti":
      return amount * 1024 * 1024;
    case undefined:
      return amount / (1024 * 1024);
    default:
      return null;
  }
}

/** `kubectl top pod -n <namespace>` 取 app pod 常驻内存（MiB）；取不到数时返回 skipped 原因。 */
async function measureAppMemoryMiB(namespace) {
  const kubeconfig = envOf("KUBECONFIG", path.join(os.homedir(), ".kube", "config"));
  let stdout;
  try {
    const result = await execFileAsync("kubectl", ["top", "pod", "-n", namespace, "--no-headers"], {
      env: { ...process.env, KUBECONFIG: kubeconfig },
      timeout: 20_000,
    });
    stdout = result.stdout;
  } catch (error) {
    const detail = String(error?.stderr ?? error?.message ?? error).split("\n")[0].trim();
    return { skipped: `kubectl top 取不到数：${detail || "未知错误"}` };
  }

  const pods = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, , memory] = line.split(/\s+/);
      return { name, memory };
    });
  const appPod = pods.find((pod) => !pod.name.startsWith("db-"));
  if (!appPod) return { skipped: `命名空间 ${namespace} 没有 app pod` };

  const value = memoryMiB(appPod.memory);
  if (value === null) return { skipped: `无法解析内存读数：${appPod.memory}` };
  return { value: round(value, 0) };
}

async function main() {
  const baseUrl = baseUrlOf(envOf("PERF_BASE_URL", DEFAULT_BASE_URL));
  const samples = sampleCountOf(envOf("PERF_SAMPLES", DEFAULT_SAMPLES));
  const credentialsPath = envOf(
    "PERF_CREDENTIALS",
    path.join(os.homedir(), ".config", "mkacg-perf", "credentials.json"),
  );
  const namespace = envOf("PERF_NAMESPACE", DEFAULT_NAMESPACE);

  let cookie;
  try {
    cookie = await loginFromFile(credentialsPath, baseUrl);
  } catch (error) {
    console.error(`登录失败：${error.message}`);
    process.exit(1);
  }

  const defs = new Map(METRIC_DEFS.map((def) => [def.id, def]));
  const results = new Map();

  const settle = (id, value) => {
    const def = defs.get(id);
    results.set(id, { value, result: verdictOf(value, def.threshold, def.op) });
  };
  const skip = (id, reason) => {
    results.set(id, { value: null, result: "skipped", reason });
  };
  const failed = (id, error) => {
    results.set(id, { value: null, result: "fail", reason: error.message });
  };

  const p95Targets = [
    ["A1", "/api/health"],
    ["A2", "/api/workbench"],
    ["A3", "/api/tasks"],
    ["A4", "/api/assets"],
  ];
  for (const [id, pathname] of p95Targets) {
    try {
      const ms = await measureP95(new URL(pathname, baseUrl), cookie, samples);
      settle(id, round(ms, 1));
    } catch (error) {
      failed(id, error);
    }
  }

  let targets;
  try {
    targets = await discoverTargets(baseUrl, cookie);
  } catch (error) {
    targets = { mainTaskId: null, mainArtifactId: null, longImageTaskId: null };
    for (const id of ["A5", "A6", "C1", "C2", "C3", "D1"]) failed(id, error);
  }

  if (targets.mainTaskId !== null) {
    const mainTaskPath = `/api/tasks/${encodeURIComponent(targets.mainTaskId)}`;
    try {
      const ms = await measureP95(new URL(mainTaskPath, baseUrl), cookie, samples);
      settle("A5", round(ms, 1));
    } catch (error) {
      failed("A5", error);
    }
    try {
      const ms = await measureP95(new URL(`${mainTaskPath}/validation`, baseUrl), cookie, samples);
      settle("A6", round(ms, 1));
    } catch (error) {
      failed("A6", error);
    }

    const upscaleUrl = new URL(`${mainTaskPath}/post-processed`, baseUrl);
    upscaleUrl.searchParams.set("op", "upscale");
    upscaleUrl.searchParams.set("edge", "8192");
    try {
      settle("C1", round(await measureMinOfTwo(upscaleUrl, cookie), 2));
    } catch (error) {
      failed("C1", error);
    }

    const fitUrl = new URL(`${mainTaskPath}/post-processed`, baseUrl);
    fitUrl.searchParams.set("op", "fit");
    fitUrl.searchParams.set("w", "2048");
    fitUrl.searchParams.set("h", "2048");
    try {
      settle("C2", round(await measureMinOfTwo(fitUrl, cookie), 2));
    } catch (error) {
      failed("C2", error);
    }

    try {
      const artifactUrl = new URL(`/api/files/artifacts/${encodeURIComponent(targets.mainArtifactId)}`, baseUrl);
      settle("D1", await measureDownloadThroughput(artifactUrl, cookie));
    } catch (error) {
      failed("D1", error);
    }
  } else if (targets.mainTaskId === null && results.get("A5") === undefined) {
    for (const id of ["A5", "A6", "C1", "C2", "D1"]) skip(id, "没有带成品图的任务");
  }

  if (targets.longImageTaskId !== null) {
    try {
      const longImageUrl = new URL(`/api/tasks/${encodeURIComponent(targets.longImageTaskId)}/long-image`, baseUrl);
      settle("C3", round(await measureMinOfTwo(longImageUrl, cookie), 2));
    } catch (error) {
      failed("C3", error);
    }
  } else if (results.get("C3") === undefined) {
    skip("C3", "没有 2 张成品图的任务");
  }

  for (const [id, pathname] of [
    ["B1", "/workbench"],
    ["B2", "/tasks"],
    ["B3", "/library"],
    ["B4", "/settings"],
    ["B5", "/copy"],
  ]) {
    try {
      const ms = await measureP95(new URL(pathname, baseUrl), cookie, samples);
      settle(id, round(ms, 1));
    } catch (error) {
      failed(id, error);
    }
  }

  const memory = await measureAppMemoryMiB(namespace);
  if (memory.skipped) skip("D2", memory.skipped);
  else settle("D2", memory.value);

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
}

main().catch((error) => {
  console.error(`性能基准运行失败：${error.message}`);
  process.exit(1);
});
