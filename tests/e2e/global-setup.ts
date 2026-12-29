import { chromium } from "@playwright/test";
import pg from "pg";

import { clearTaskData } from "../support/clear-task-data";

/**
 * 预热 dev server，让后面的用例不与首编译冲突。
 *
 * 首次编译完成的瞬间 Next 会向已连接的浏览器推一次 HMR 更新，浏览器随即整页刷新。
 * 这次刷新恰好落在 bootstrap 第一条用例的「注册」点击上时，点击会被刷新打断，
 * 服务端 action 收不到提交，表现为「点了没反应」，且库里没有新账号。
 *
 * 两层预热缺一不可：
 * 1. HTTP 预热把服务端组件编译出来；
 * 2. 浏览器预热把客户端 chunk 也编译出来，并等那次整页刷新自己刷完——
 *    等到「连续一段检查都没有新导航」才算稳定。只做第 1 层时首个真实浏览器仍会撞上这次刷新。
 *
 * webServer 与 globalSetup 的先后顺序不保证，因此带重试。
 */
async function warmUp(): Promise<void> {
  const port = Number(process.env.E2E_PORT ?? 3100);
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  // 每条路径连续两次 200/302 才算编译稳定。
  for (const path of ["/api/health", "/login", "/login"]) {
    const url = `http://127.0.0.1:${port}${path}`;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const response = await fetch(url, { redirect: "manual" });
        if (response.ok || response.status === 302) {
          await sleep(1500);
          const again = await fetch(url, { redirect: "manual" });
          if (again.ok || again.status === 302) break;
        }
      } catch {
        // 服务还没起来：等一会儿再试。
      }
      await sleep(1000);
    }
  }

  await warmUpBrowser(port, sleep);
}

/** 用真实浏览器打开登录页，等 HMR 的整页刷新安静下来。 */
async function warmUpBrowser(port: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  const browser = await chromium.launch();
  try {
    for (const path of ["/login", "/login"]) {
      const page = await browser.newPage();
      let navigations = 0;
      page.on("framenavigated", () => {
        navigations += 1;
      });
      try {
        await page.goto(`http://127.0.0.1:${port}${path}`, { timeout: 60_000 });

        // 连续三次检查（1.5 秒）没有新导航即认为已稳定；最多等 40 秒。
        let stable = 0;
        for (let tick = 0; tick < 80 && stable < 3; tick += 1) {
          const before = navigations;
          await sleep(500);
          stable = navigations === before ? stable + 1 : 0;
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}
/**
 * e2e 前置：清空账号与会话，让「首次注册」用例在空库上运行；
 * 并清空网关与 Agent 绑定，让每条链路都从「未配置」的默认状态开始；
 * 再清空任务与素材，让连续跑 e2e 时上一轮的数据不会串到这一轮的断言里（MKACG-1084）。
 *
 * 网关角色是唯一键，跨轮残留会让「未配置」这类断言直接失真，因此整表清空而不是按名前缀清。
 * 任务同理：列表与工作台断言「卡片几条」「统计与库里条数一致」，上一轮留下的任务会让它们失真。
 * 只对 DATABASE_URL 指向的库生效；CI 与本地 e2e 都指向测试库。
 */
export default async function setup(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("e2e 需要 DATABASE_URL");

  await warmUp();

  const pool = new pg.Pool({ connectionString });
  try {
    await pool.query('DELETE FROM "session"');
    await pool.query('DELETE FROM "user"');
    await pool.query('DELETE FROM "agent_binding"');
    await pool.query('DELETE FROM "gateway"');
    await pool.query('DELETE FROM "setting"');
    // 任务与素材：列表条数、工作台统计、文案清单都按「库里只有本轮数据」断言。
    await clearTaskData(pool);
  } finally {
    await pool.end();
  }
}
