/**
 * 设置的持久化（docs/prd/00-overview.md 第 7 节 `setting`）。
 *
 * 一行一个键，`value` 是 JSON，读不到就退回登记表里的默认值 —— 表里只有被改过的项。
 */
import { getDb } from "@/lib/db";

export interface SettingRecord {
  key: string;
  value: unknown;
  updatedAt: Date;
}

export async function listSettingRecords(): Promise<SettingRecord[]> {
  return getDb().setting.findMany({ select: { key: true, value: true, updatedAt: true } });
}

export async function upsertSettingRecord(key: string, value: unknown): Promise<SettingRecord> {
  return getDb().setting.upsert({
    where: { key },
    create: { key, value: value as never },
    update: { value: value as never },
    select: { key: true, value: true, updatedAt: true },
  });
}
