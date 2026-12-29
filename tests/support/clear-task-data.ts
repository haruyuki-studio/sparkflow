import type pg from "pg";

/**
 * 清掉任务与素材，连同挂在它们下面的执行、成品、校验、评审、文案与槽位（MKACG-1084）。
 *
 * 顺序不能反：`task_asset` 对 `asset` 是 Restrict，素材被任务引用时删不动，
 * 所以先删 `task`（槽位随之级联），再删 `asset`。
 *
 * `run` / `run_stage` / `artifact` / `check_result` / `seam_result` / `review` /
 * `copy_doc` / `copy_job` / `task_asset` 都由 `prisma/migrations` 里的
 * `ON DELETE CASCADE` 跟着 `task` 一起走，这里不另列子表清单 —— 结构改了，级联本身就改了。
 *
 * e2e 的 `global-setup` 与集成用例共用这一份：同一套数据库连续跑 e2e 时，
 * 上一轮留下的任务会让「列表里只有本次这一条」这类断言失真。
 */
export async function clearTaskData(pool: pg.Pool): Promise<void> {
  await pool.query('DELETE FROM "task"');
  await pool.query('DELETE FROM "asset"');
}
