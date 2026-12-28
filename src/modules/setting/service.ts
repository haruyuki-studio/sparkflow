/**
 * 设置的读取与写入（docs/prd/07-settings.md MUST 1、5、6）。
 *
 * 设置只有一份，所有读取方拿到同一份配置；写入只落被改过的键，其余键靠默认值兜底。
 */
import { AppError } from "@/lib/errors";
import { SETTINGS, findSetting, type SettingEntry } from "./registry";
import { listSettingRecords, upsertSettingRecord } from "./repo";
import type { PatchSettingsInput } from "./schema";
import { toSettingView, type SettingView } from "./view";

export async function listSettings(): Promise<SettingView[]> {
  const records = await listSettingRecords();
  const byKey = new Map(records.map((record) => [record.key, record]));
  return SETTINGS.map((entry) => toSettingView(entry, byKey.get(entry.key)));
}

/** 按分组取一份键值，执行链路用它读通用规则与默认参数。 */
export async function readSettingValues(): Promise<Record<string, boolean | string>> {
  const views = await listSettings();
  return Object.fromEntries(views.map((view) => [view.key, view.value]));
}

export async function patchSettings(input: PatchSettingsInput): Promise<SettingView[]> {
  const entries = Object.entries(input);

  const validated = entries.map(([key, value]) => {
    const entry = findSetting(key);
    if (!entry) {
      throw AppError.validationFailed("未知的设置项", { code: "SETTING_UNKNOWN", key });
    }
    if (typeof value !== (entry.kind === "boolean" ? "boolean" : "string")) {
      throw AppError.validationFailed("设置项的取值类型不对", {
        code: "SETTING_TYPE_MISMATCH",
        key,
        expected: entry.kind,
      });
    }
    return { entry: entry as SettingEntry, value };
  });

  for (const { entry, value } of validated) {
    await upsertSettingRecord(entry.key, value);
  }

  return listSettings();
}
