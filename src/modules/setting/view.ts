/**
 * 设置对外视图（docs/prd/07-settings.md「通用规则 / 功能开关 / 默认参数」）。
 *
 * 每项都给出「当前值」与「默认值」：界面据此显示是否被改过，恢复默认不需要另一套接口。
 */
import type { SettingEntry, SettingGroup, SettingKind } from "./registry";
import type { SettingRecord } from "./repo";

export interface SettingView {
  key: string;
  label: string;
  description: string;
  kind: SettingKind;
  group: SettingGroup;
  value: boolean | string;
  defaultValue: boolean | string;
  /** 当前值是否与默认值不同。 */
  changed: boolean;
  updatedAt: string | null;
}

export function toSettingView(
  entry: SettingEntry,
  record: SettingRecord | undefined,
): SettingView {
  const value = coerceValue(entry, record?.value);

  return {
    key: entry.key,
    label: entry.label,
    description: entry.description,
    kind: entry.kind,
    group: entry.group,
    value,
    defaultValue: entry.defaultValue,
    changed: value !== entry.defaultValue,
    updatedAt: record?.updatedAt.toISOString() ?? null,
  };
}

/** 库里存的值类型不对时退回默认值，不让一条坏数据把整页带崩。 */
function coerceValue(entry: SettingEntry, raw: unknown): boolean | string {
  if (entry.kind === "boolean") {
    return typeof raw === "boolean" ? raw : (entry.defaultValue as boolean);
  }
  return typeof raw === "string" ? raw : (entry.defaultValue as string);
}
