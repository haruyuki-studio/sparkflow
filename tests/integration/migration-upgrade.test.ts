import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { describe, expect, test } from "vitest";

/**
 * 已部署库的 schema 升级（MKACG-1110）。
 *
 * `prisma migrate deploy` 只应用 `_prisma_migrations` 里没记录过的迁移。这里在真实 PostgreSQL 上
 * 起临时库复现两种库，再用 `prisma migrate deploy` 验证：
 * - AC-1 全新库：init + 新增迁移一起应用，`run.judge_error` 存在，`prisma migrate status` 无 pending；
 * - AC-2 旧库（init 已 applied、无 judge_error）：只应用新增迁移，`judge_error` 被补上；
 * - AC-2 生产现场（init 已 applied、已手工加过 judge_error）：`IF NOT EXISTS` 不报错，列仍在。
 */

const ROOT = path.resolve(import.meta.dirname, "../..");
const INIT_SQL = readFileSync(
  path.join(ROOT, "prisma/migrations/20261228190000_init/migration.sql"),
  "utf8",
);
const INIT_CHECKSUM = "34a4977debeefdfb27be673905c82cca2d2d4af0a447403737f8dabd676ebee1";
const TIMEOUT = 60_000;

function databaseUrl(name?: string): string {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("集成测试需要 DATABASE_URL");
  const url = new URL(raw);
  if (name) url.pathname = `/${name}`;
  return url.toString();
}

async function withTempDatabase(run: (connectionString: string) => Promise<void>): Promise<void> {
  const admin = new pg.Client({ connectionString: databaseUrl() });
  await admin.connect();
  const name = `mkacg_1110_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    try {
      await run(databaseUrl(name));
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
  } finally {
    await admin.end();
  }
}

function runPrisma(args: string[], connectionString: string): { status: number; output: string } {
  try {
    const stdout = execFileSync("pnpm", ["exec", "prisma", ...args], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: connectionString },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, output: stdout };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? 1, output: `${failure.stdout ?? ""}${failure.stderr ?? ""}` };
  }
}

async function columnType(connectionString: string): Promise<string | null> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const result = await client.query<{ data_type: string }>(
      `SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'run' AND column_name = 'judge_error'`,
    );
    return result.rows[0]?.data_type ?? null;
  } finally {
    await client.end();
  }
}

/** 复现「已部署库」：手工执行旧 init 建表，并在 `_prisma_migrations` 里记下它已 applied。 */
async function seedDeployedDatabase(connectionString: string, options: { withJudgeError: boolean }): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(INIT_SQL);
    await client.query(`
      CREATE TABLE "_prisma_migrations" (
        "id"                  VARCHAR(36) PRIMARY KEY NOT NULL,
        "checksum"            VARCHAR(64) NOT NULL,
        "finished_at"         TIMESTAMPTZ,
        "migration_name"      VARCHAR(255) NOT NULL,
        "logs"                TEXT,
        "rolled_back_at"      TIMESTAMPTZ,
        "started_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
        "applied_steps_count" INTEGER NOT NULL DEFAULT 0
      )
    `);
    await client.query(
      `INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
       VALUES ($1, $2, now(), '20261228190000_init', now(), 1)`,
      [randomUUID(), INIT_CHECKSUM],
    );
    if (options.withJudgeError) {
      await client.query('ALTER TABLE "run" ADD COLUMN "judge_error" JSONB;');
    }
  } finally {
    await client.end();
  }
}

describe("已部署库的 schema 升级（集成，MKACG-1110）", () => {
  test(
    "AC-1 全新库：pnpm db:deploy 后 run.judge_error 存在，prisma migrate status 无 pending",
    async () => {
      await withTempDatabase(async (connectionString) => {
        const deploy = runPrisma(["migrate", "deploy"], connectionString);
        expect(deploy.output).toContain("All migrations have been successfully applied.");
        expect(deploy.status).toBe(0);

        expect(await columnType(connectionString)).toBe("jsonb");

        const status = runPrisma(["migrate", "status"], connectionString);
        expect(status.output).toContain("Database schema is up to date!");
        expect(status.status).toBe(0);
      });
    },
    TIMEOUT,
  );

  test(
    "AC-2 旧库升级：init 已 applied 且无 judge_error，pnpm db:deploy 后列存在且不报错",
    async () => {
      await withTempDatabase(async (connectionString) => {
        await seedDeployedDatabase(connectionString, { withJudgeError: false });
        expect(await columnType(connectionString)).toBeNull();

        const deploy = runPrisma(["migrate", "deploy"], connectionString);
        expect(deploy.output).toContain("Applying migration `20261230120000_add_run_judge_error`");
        expect(deploy.output).toContain("All migrations have been successfully applied.");
        expect(deploy.status).toBe(0);

        expect(await columnType(connectionString)).toBe("jsonb");
      });
    },
    TIMEOUT,
  );

  test(
    "AC-2 生产现场：init 已 applied 且已手工加过 judge_error，pnpm db:deploy 不因列已存在而报错",
    async () => {
      await withTempDatabase(async (connectionString) => {
        await seedDeployedDatabase(connectionString, { withJudgeError: true });

        const deploy = runPrisma(["migrate", "deploy"], connectionString);
        expect(deploy.output).toContain("Applying migration `20261230120000_add_run_judge_error`");
        expect(deploy.status).toBe(0);

        expect(await columnType(connectionString)).toBe("jsonb");
      });
    },
    TIMEOUT,
  );
});
