import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * 迁移约定的回归护栏（MKACG-1110）。
 *
 * `prisma migrate deploy` 只应用 `_prisma_migrations` 里没记录过的迁移：改了已应用的迁移，
 * 已部署库不会重放，checksum 还会与库里的记录对不上。所以：
 * - `init` 迁移的内容必须停在已部署库记录的 checksum（34a4977d…），任何后续 schema 变更新增迁移文件；
 * - `run.judge_error` 由独立迁移用 `ADD COLUMN IF NOT EXISTS` 补齐，手工加过列的库也能重放。
 */

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIGRATIONS_DIR = path.join(ROOT, "prisma/migrations");
const INIT_NAME = "20261228190000_init";
const JUDGE_ERROR_MIGRATION = "20261230120000_add_run_judge_error";

/** 已部署库 `_prisma_migrations` 里 `20261228190000_init` 记录的 checksum。 */
const DEPLOYED_INIT_CHECKSUM = "34a4977debeefdfb27be673905c82cca2d2d4af0a447403737f8dabd676ebee1";

function readMigration(name: string): string {
  return readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf8");
}

describe("Prisma 迁移约定（MKACG-1110）", () => {
  it("init 迁移与已部署库记录的 checksum 一致，且不含后续新增的 judge_error", () => {
    const sql = readMigration(INIT_NAME);
    const checksum = createHash("sha256").update(sql).digest("hex");

    expect(checksum).toBe(DEPLOYED_INIT_CHECKSUM);
    expect(sql).not.toContain("judge_error");
  });

  it("judge_error 由独立迁移幂等补齐", () => {
    const sql = readMigration(JUDGE_ERROR_MIGRATION);

    expect(sql).toContain('ALTER TABLE "run" ADD COLUMN IF NOT EXISTS "judge_error" JSONB;');
  });

  it("每个迁移目录都有 migration.sql", () => {
    const dirs = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(dirs).toContain(INIT_NAME);
    expect(dirs).toContain(JUDGE_ERROR_MIGRATION);
    for (const dir of dirs) {
      expect(readMigration(dir).trim().length, dir).toBeGreaterThan(0);
    }
  });
});
