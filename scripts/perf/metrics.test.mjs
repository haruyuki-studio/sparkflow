import { describe, expect, it } from "vitest";
import {
  METRIC_DEFS,
  appEnvOf,
  isDecline,
  isLoopbackBaseUrl,
  median,
  p95,
  renderPerfJson,
  renderTable,
  shanghaiDate,
  verdictOf,
  vmRssMiB,
} from "./metrics.mjs";

describe("AC-2 p95", () => {
  it("取升序后第 ceil(0.95 × n) 个样本", () => {
    // 20 个样本：ceil(19) = 19 → 升序第 19 个
    const samples = Array.from({ length: 20 }, (_, index) => 20 - index);
    expect(p95(samples)).toBe(19);
  });

  it("排序后再取，与输入顺序无关", () => {
    expect(p95([300, 10, 200, 100, 50])).toBe(300);
    expect(p95([10, 20])).toBe(20);
    expect(p95([42])).toBe(42);
  });

  it("空样本返回 null，非有限数先剔除", () => {
    expect(p95([])).toBeNull();
    expect(p95([Number.NaN, 5, Number.POSITIVE_INFINITY])).toBe(5);
  });
});

describe("AC-2 verdictOf 阈值判定", () => {
  it("低优指标（le）不超过阈值过关，超过阈值失败", () => {
    expect(verdictOf(9, 100, "le")).toBe("pass");
    expect(verdictOf(100, 100, "le")).toBe("pass");
    expect(verdictOf(100.1, 100, "le")).toBe("fail");
  });

  it("高优指标（ge）不低于阈值过关，低于阈值失败", () => {
    expect(verdictOf(20, 20, "ge")).toBe("pass");
    expect(verdictOf(19.9, 20, "ge")).toBe("fail");
  });

  it("没有实测值记 skipped", () => {
    expect(verdictOf(null, 100, "le")).toBe("skipped");
    expect(verdictOf(undefined, 20, "ge")).toBe("skipped");
    expect(verdictOf(Number.NaN, 100, "le")).toBe("skipped");
  });

  it("未知方向直接抛错", () => {
    expect(() => verdictOf(1, 1, "eq")).toThrow("未知的判定方向");
  });
});

describe("AC-2 median 中位数", () => {
  it("奇数个取中间，偶数个取中间两个的平均", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("空样本返回 null", () => {
    expect(median([])).toBeNull();
  });
});

describe("AC-2 isDecline 下降判定", () => {
  it("结果为 fail 直接判下降；skipped 不参与判定", () => {
    expect(isDecline({ value: 120, result: "fail", op: "le", history: [1, 1, 1] })).toBe(true);
    expect(isDecline({ value: null, result: "skipped", op: "le", history: [1, 1, 1] })).toBe(false);
  });

  it("低优指标实测超过近 7 次中位数的 1.5 倍判下降", () => {
    const history = Array.from({ length: 7 }, () => 100);
    expect(isDecline({ value: 151, result: "pass", op: "le", history })).toBe(true);
    expect(isDecline({ value: 150, result: "pass", op: "le", history })).toBe(false);
  });

  it("高优指标实测低于近 7 次中位数的 1/1.5 判下降", () => {
    const history = Array.from({ length: 7 }, () => 30);
    expect(isDecline({ value: 19.9, result: "pass", op: "ge", history })).toBe(true);
    expect(isDecline({ value: 20, result: "pass", op: "ge", history })).toBe(false);
  });

  it("历史不足 7 次按已有次数算；没有历史只看阈值", () => {
    expect(isDecline({ value: 16, result: "pass", op: "le", history: [10, 10] })).toBe(true);
    expect(isDecline({ value: 999, result: "pass", op: "le", history: [] })).toBe(false);
  });

  it("只取最近 7 次历史", () => {
    const history = [1, 1, 1, 1, 1000, 1000, 1000, 1000];
    // 近 7 次的中位数是 1000，1400 未超过 1500；若用全部 8 次，中位数 500.5 会误判下降
    expect(isDecline({ value: 1400, result: "pass", op: "le", history })).toBe(false);
  });
});

describe("AC-2 shanghaiDate", () => {
  it("按 Asia/Shanghai 的日期切日", () => {
    expect(shanghaiDate(new Date("2026-12-30T15:59:59Z"))).toBe("2026-12-30");
    expect(shanghaiDate(new Date("2026-12-30T16:00:00Z"))).toBe("2026-12-31");
  });
});

describe("AC-2 结果表与机器可读块", () => {
  const rows = [
    { ...METRIC_DEFS[0], value: 9, result: "pass" },
    { ...METRIC_DEFS[13], value: 812.4, result: "pass" },
    { ...METRIC_DEFS[14], value: null, result: "skipped", reason: "读不到 /proc/<pid>/status 的 VmRSS" },
  ];

  it("表格包含编号、指标、实测、阈值、结果，skipped 写明原因", () => {
    const table = renderTable(rows);
    const lines = table.split("\n");
    expect(lines[0]).toBe("| 编号 | 指标 | 实测 | 阈值 | 结果 |");
    expect(lines[2]).toBe("| A1 | GET /api/health p95 | 9 ms | ≤ 100 ms | pass |");
    expect(lines[3]).toBe("| B7 | 页面 /tasks/:id 加载 p95 | 812.4 ms | ≤ 1500 ms | pass |");
    expect(lines[4]).toBe(
      "| D1 | 应用进程常驻内存 RSS | — | ≤ 1536 MiB | skipped（读不到 /proc/<pid>/status 的 VmRSS） |",
    );
  });

  it("PERF-JSON 去掉注释标记后是单行可解析 JSON", () => {
    const block = renderPerfJson({ date: "2026-12-31", baseUrl: "https://example.test", metrics: [] });
    expect(block.startsWith("<!-- PERF-JSON\n")).toBe(true);
    expect(block.endsWith("\n-->")).toBe(true);
    const jsonLine = block.slice("<!-- PERF-JSON\n".length, -"\n-->".length);
    expect(jsonLine).not.toContain("\n");
    expect(JSON.parse(jsonLine)).toEqual({
      date: "2026-12-31",
      baseUrl: "https://example.test",
      metrics: [],
    });
  });

  it("指标清单覆盖 A1–A7、B1–B7、D1 共 15 项", () => {
    const ids = METRIC_DEFS.map((def) => def.id);
    expect(ids).toEqual([
      "A1", "A2", "A3", "A4", "A5", "A6", "A7",
      "B1", "B2", "B3", "B4", "B5", "B6", "B7",
      "D1",
    ]);
  });
});

describe("AC-2 appEnvOf 运行环境", () => {
  it("固定写入 mock 适配器与三个运行参数", () => {
    expect(
      appEnvOf({
        baseEnv: { PATH: "/usr/bin", GENERATION_ADAPTER: "real", AUTH_SECRET: "old", OTHER: "1" },
        authSecret: "new-secret",
        databaseUrl: "postgresql://u:p@127.0.0.1:5433/db",
        uploadDir: "/home/u/.cache/mkacg-perf/run-1",
      }),
    ).toEqual({
      PATH: "/usr/bin",
      OTHER: "1",
      GENERATION_ADAPTER: "mock",
      AUTH_SECRET: "new-secret",
      DATABASE_URL: "postgresql://u:p@127.0.0.1:5433/db",
      UPLOAD_DIR: "/home/u/.cache/mkacg-perf/run-1",
    });
  });

  it("没有 baseEnv 时只产出四个变量", () => {
    const env = appEnvOf({
      authSecret: "s",
      databaseUrl: "postgresql://u:p@127.0.0.1:5433/db",
      uploadDir: "/home/u/uploads",
    });
    expect(Object.keys(env).sort()).toEqual(["AUTH_SECRET", "DATABASE_URL", "GENERATION_ADAPTER", "UPLOAD_DIR"]);
    expect(env.GENERATION_ADAPTER).toBe("mock");
  });
});

describe("AC-2 isLoopbackBaseUrl 被测地址", () => {
  it("只接受本机临时端口的 http 地址", () => {
    expect(isLoopbackBaseUrl("http://127.0.0.1:1234")).toBe(true);
    expect(isLoopbackBaseUrl("http://127.0.0.1:65535/")).toBe(true);
  });

  it("拒绝非 http、非 127.0.0.1、没有端口与无法解析的地址", () => {
    expect(isLoopbackBaseUrl("https://127.0.0.1:1234")).toBe(false);
    expect(isLoopbackBaseUrl("http://localhost:1234")).toBe(false);
    expect(isLoopbackBaseUrl("http://example.com:1234")).toBe(false);
    expect(isLoopbackBaseUrl("http://127.0.0.1")).toBe(false);
    expect(isLoopbackBaseUrl("http://127.0.0.1:80")).toBe(false);
    expect(isLoopbackBaseUrl("not a url")).toBe(false);
    expect(isLoopbackBaseUrl("")).toBe(false);
  });
});

describe("AC-2 vmRssMiB 解析 /proc/<pid>/status", () => {
  const sample = ["Name:\tnext-server", "State:\tS (sleeping)", "PPid:\t1234", "VmRSS:\t  12288 kB", "Threads:\t7"].join(
    "\n",
  );

  it("把 VmRSS 的 kB 换算成 MiB", () => {
    expect(vmRssMiB(sample)).toBe(12);
    expect(vmRssMiB("VmRSS:\t2048 kB\n")).toBe(2);
  });

  it("没有 VmRSS 行或不是 VmRSS 时返回 null", () => {
    expect(vmRssMiB("Name:\tnext-server\n")).toBeNull();
    expect(vmRssMiB("VmHWM:\t  12288 kB\n")).toBeNull();
    expect(vmRssMiB(undefined)).toBeNull();
    expect(vmRssMiB("")).toBeNull();
  });
});
