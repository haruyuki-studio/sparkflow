-- 五项自检判定没做成时记录原因的可空列（MKACG-1103）：`run.judge_error`。
-- 单独一条迁移补齐已部署库；`IF NOT EXISTS` 让手工加过列的库也能安全重放。
ALTER TABLE "run" ADD COLUMN IF NOT EXISTS "judge_error" JSONB;
