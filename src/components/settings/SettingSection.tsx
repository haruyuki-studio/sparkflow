"use client";

/**
 * 通用规则 / 功能开关 / 默认参数区块（docs/prd/07-settings.md）。
 *
 * 三组共用一份设置：布尔项渲染成 `role="switch"` 的开关（AC-07-8），
 * 默认参数渲染成下拉（值是任务参数枚举，选完即存），其余文本项才是输入框 + 保存。
 * 所有改动即时提交 `PATCH /api/settings`，没有整块的保存按钮。
 */
import { useState } from "react";

import { fetchJson } from "@/components/api";
import { Panel } from "@/components/ui/Panel";
import { Switch } from "@/components/ui/Switch";
import { INPUT_CLASS, SELECT_CLASS, buttonClass, noticeClass } from "@/components/ui/styles";
import type { SettingView } from "@/modules/setting/view";

import { PARAM_OPTIONS, paramOptions } from "./param-options";

interface SettingSectionProps {
  initialSettings: SettingView[];
}

const GROUPS: { group: SettingView["group"]; title: string; description: string }[] = [
  { group: "rule", title: "通用规则", description: "打开的项目会出现在向导第一步的规则提示里。" },
  { group: "feature", title: "功能开关", description: "控制工作台提示条、自动文案与评审默认值。" },
  { group: "param", title: "默认参数", description: "只影响新建任务，已存在的任务参数不变。" },
];

export function SettingSection({ initialSettings }: SettingSectionProps) {
  const [settings, setSettings] = useState(initialSettings);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initialSettings.filter((item) => item.kind === "text").map((item) => [item.key, String(item.value)]),
    ),
  );

  async function patch(key: string, value: boolean | string) {
    setBusyKey(key);
    setError(null);
    try {
      const data = await fetchJson<{ settings: SettingView[] }>("/api/settings", {
        method: "PATCH",
        body: JSON.stringify({ [key]: value }),
      });
      setSettings(data.settings);
      setDrafts((drafts) => {
        const next = { ...drafts };
        for (const item of data.settings) {
          if (item.kind === "text") next[item.key] = String(item.value);
        }
        return next;
      });
    } catch (patchError) {
      setError(patchError instanceof Error ? patchError.message : "保存失败");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-heading font-semibold text-ink">规则与默认参数</h2>
        <p className="text-footnote text-ink-tertiary">
          这些键与默认值以 docs/prd/07-settings.md 的表格为准。
        </p>
      </div>

      {error ? <p className={noticeClass("danger")}>{error}</p> : null}

      {GROUPS.map((group) => {
        const items = settings.filter((item) => item.group === group.group);
        if (items.length === 0) return null;

        return (
          <Panel key={group.group} title={group.title} description={group.description}>
            <ul className="space-y-3">
              {items.map((item) => {
                const options = PARAM_OPTIONS[item.key];
                return (
                  <li key={item.key} className="flex items-start justify-between gap-4">
                    <div className="space-y-0.5">
                      <p className="text-body text-ink">{item.label}</p>
                      <p className="text-caption text-ink-tertiary">{item.description}</p>
                    </div>

                    {item.kind === "boolean" ? (
                      <Switch
                        checked={Boolean(item.value)}
                        disabled={busyKey === item.key}
                        label={item.label}
                        onChange={(next) => patch(item.key, next)}
                      />
                    ) : options ? (
                      <select
                        className={SELECT_CLASS + " w-40"}
                        value={String(item.value)}
                        onChange={(event) => patch(item.key, event.target.value)}
                        aria-label={item.label}
                        disabled={busyKey === item.key}
                        data-testid={`setting-input-${item.key}`}
                      >
                        {paramOptions(item.key, String(item.value)).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="flex items-center gap-2">
                        <input
                          className={INPUT_CLASS + " w-28"}
                          value={drafts[item.key] ?? String(item.value)}
                          onChange={(event) =>
                            setDrafts((drafts) => ({ ...drafts, [item.key]: event.target.value }))
                          }
                          aria-label={item.label}
                          data-testid={`setting-input-${item.key}`}
                        />
                        <button
                          type="button"
                          className={buttonClass({ variant: "secondary", size: "sm" })}
                          onClick={() => patch(item.key, drafts[item.key] ?? String(item.value))}
                          disabled={busyKey === item.key}
                          data-testid={`setting-save-${item.key}`}
                        >
                          保存
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Panel>
        );
      })}
    </section>
  );
}
