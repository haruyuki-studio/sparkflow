"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJson } from "@/components/api";
import { noticeClass, buttonClass } from "@/components/ui/styles";
import { ErrorState } from "@/components/ui/ErrorState";
import {
  PURPOSE_STAGE_KEYS,
  PURPOSE_STAGE_LOGS,
  RUN_STATUS_LABELS,
  STAGE_KEY_LABELS,
  STAGE_STATUS_LABELS,
  STAGE_TOTAL,
} from "@/modules/pipeline/constants";
import type { RunDetail, RunStageView } from "@/modules/pipeline/service";
import type { TaskPurpose } from "@/modules/task/schema";

/**
 * 向导第 3 步：执行。
 *
 * 界面只读执行结果，不写状态（PRD MUST 5）：一切来自 `GET /api/tasks/[id]/runs`，
 * 阶段是状态源，任务的「进行中 / 待校验 / 失败」由服务端按阶段派生。
 *
 * 进度用文字表达（`n / 4 · 百分比` + 每段的状态文字），不让颜色独自承担信息。
 */
const POLL_INTERVAL_MS = 1000;

/** 成品图预览用的宽度，够 4:3 预览清晰又不必拉原图。 */
const PREVIEW_WIDTH = 960;

export interface RunStepProps {
  taskId: string;
  purpose: TaskPurpose;
  /** 用途 · 比例 · 材质这类一行摘要，由向导壳拼好传进来。 */
  hint?: string;
  /** 执行结束（成功或失败）时通知向导壳。 */
  onSettled?: (run: RunDetail) => void;
}


function failureMessageOf(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message ? message : null;
}

function isActive(status: string): boolean {
  return status === "pending" || status === "running";
}

function stageStatusLabel(status: string): string {
  return (STAGE_STATUS_LABELS as Record<string, string>)[status] ?? status;
}

/** 一段的状态圆点：完成的打勾、进行中的呼吸、失败的叉、等待的写序号。 */
function StageIndicator({ stage, index }: { stage: RunStageView; index: number }) {
  const base =
    "mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-meta font-semibold";

  if (stage.status === "done") {
    return (
      <span className={`${base} bg-positive-soft text-positive`} aria-hidden="true">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    );
  }
  if (stage.status === "failed") {
    return (
      <span className={`${base} bg-danger-soft text-danger`} aria-hidden="true">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round">
          <path d="M7 7l10 10M17 7L7 17" />
        </svg>
      </span>
    );
  }
  if (stage.status === "running") {
    return (
      <span className={`${base} stage-pulse bg-status-running-soft text-status-running`} aria-hidden="true">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor">
          <circle cx="12" cy="12" r="4" />
        </svg>
      </span>
    );
  }
  return (
    <span className={`${base} bg-soft text-ink-tertiary`} aria-hidden="true">
      {index + 1}
    </span>
  );
}

export function RunStep({ taskId, purpose, hint, onSettled }: RunStepProps) {
  const [run, setRun] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 变化即重新开始一轮「读取 + 轮询」，重做时用它接手新执行。 */
  const [pollKey, setPollKey] = useState(0);
  const settledRef = useRef<string | null>(null);

  // 四行文案全部来自模块常量（AGENTS.md 硬性规则 1），组件不写死段名与日志。
  const plan = PURPOSE_STAGE_KEYS[purpose].map((key, index) => ({
    key,
    name: STAGE_KEY_LABELS[key],
    logHint: PURPOSE_STAGE_LOGS[purpose][index],
  }));
  /** 每段的日志基线：还没跑完时显示计划里为这段写的那一行，跑完换成真实日志。 */
  const hintOf = (key: string): string =>
    plan.find((entry) => entry.key === key)?.logHint ?? "";

  const stages: RunStageView[] = run
    ? plan.map((entry) => {
        const found = run.stages.find((stage) => stage.key === entry.key);
        return (
          found ?? {
            key: entry.key,
            name: entry.name,
            status: "pending",
            log: null,
            error: null,
            startedAt: null,
            finishedAt: null,
          }
        );
      })
    : plan.map((entry) => ({
        key: entry.key,
        name: entry.name,
        status: "pending",
        log: null,
        error: null,
        startedAt: null,
        finishedAt: null,
      }));

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function schedule() {
      timer = setTimeout(() => void load(), POLL_INTERVAL_MS);
    }

    async function load(): Promise<void> {
      try {
        const data = await fetchJson<{ runs: RunDetail[] }>(`/api/tasks/${taskId}/runs`);
        if (stopped) return;
        const latest = data.runs[0] ?? null;
        setRun(latest);
        setError(null);
        if (latest && isActive(latest.status)) {
          schedule();
        }
      } catch (cause) {
        if (stopped) return;
        setError(cause instanceof Error ? cause.message : "读取执行进度失败");
        // 一次读失败不等于执行结束：继续按周期重试，进度条不会永久冻结在「正在生成」，
        // 下一轮读成功就会把错误清掉并接着显示真实进度。
        schedule();
        return;
      }
    }

    async function boot(): Promise<void> {
      setBusy(true);
      try {
        const data = await fetchJson<{ runs: RunDetail[] }>(`/api/tasks/${taskId}/runs`);
        if (stopped) return;
        if (data.runs.length > 0) {
          // 已经执行过：接着看它，不重复发起（重做走下面的按钮）。
          setRun(data.runs[0]);
          if (isActive(data.runs[0].status)) schedule();
          return;
        }
        const started = await fetchJson<{ run: RunDetail }>(`/api/tasks/${taskId}/runs`, {
          method: "POST",
        });
        if (stopped) return;
        setRun(started.run);
        schedule();
      } catch (cause) {
        if (stopped) return;
        setError(cause instanceof Error ? cause.message : "发起执行失败");
      } finally {
        if (!stopped) setBusy(false);
      }
    }

    void boot();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [taskId, pollKey]);

  const settled = run ? !isActive(run.status) : false;

  useEffect(() => {
    if (!run || !settled || settledRef.current === run.id) return;
    settledRef.current = run.id;
    onSettled?.(run);
  }, [run, settled, onSettled]);

  const done = stages.filter((stage) => stage.status === "done").length;
  const failedStage = stages.find((stage) => stage.status === "failed") ?? null;
  const percent = Math.round((done / STAGE_TOTAL) * 100);
  const current = stages.find((stage) => stage.status === "running") ?? null;

  const retry = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await fetchJson<{ run: RunDetail }>(`/api/tasks/${taskId}/runs`, { method: "POST" });
      settledRef.current = null;
      setPollKey((key) => key + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "重新执行失败");
    } finally {
      setBusy(false);
    }
  }, [taskId]);

  const logLine =
    failureMessageOf(run?.error) ??
    failureMessageOf(failedStage?.error) ??
    [...stages].reverse().find((stage) => stage.log)?.log ??
    "等待开始";

  return (
    <div className="grid gap-4 min-[720px]:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] min-[720px]:items-start min-[1180px]:grid-cols-2">
      <div
        className="relative overflow-hidden rounded-lg border border-line bg-soft"
        style={{ aspectRatio: "4 / 3" }}
      >
        {run?.artifact ? (
          // eslint-disable-next-line @next/next/no-img-element -- 鉴权读盘经接口，next/image 拿不到会话
          <img
            src={`${run.artifact.url}?w=${PREVIEW_WIDTH}`}
            alt={`第 ${run.attempt} 次执行的成品图`}
            className="h-full w-full object-contain"
          />
        ) : null}

        {settled ? null : (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-panel/75 px-4 text-center">
            <span className="text-footnote text-ink-tertiary">正在生成</span>
            <b className="text-heading font-semibold text-ink">{current?.name ?? plan[0].name}</b>
            <span className="text-footnote tabular-nums text-ink-secondary">
              {done + 1} / {STAGE_TOTAL} · {percent}%
            </span>
          </span>
        )}
      </div>

      <div className="space-y-3">
        <div className="space-y-1">
          <p className="text-section font-semibold text-ink">
            {run ? ((RUN_STATUS_LABELS as Record<string, string>)[run.status] ?? run.status) : "准备执行"}
          </p>
          <p className="text-footnote text-ink-tertiary">
            {hint ?? `第 ${run?.attempt ?? 1} 次执行`}
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-footnote text-ink-secondary">
            <span className="tabular-nums">
              {done} / {STAGE_TOTAL} 段
            </span>
            <span className="tabular-nums">{percent}%</span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-soft"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={STAGE_TOTAL}
            aria-valuenow={done}
            aria-label="执行进度"
          >
            <span
              className="block h-full rounded-full bg-accent-strong"
              style={{ width: `${percent}%`, transitionProperty: "width", transitionDuration: "var(--duration-bar)" }}
            />
          </div>
        </div>

        <ol className="space-y-2.5">
          {stages.map((stage, index) => (
            <li key={stage.key} className="flex items-start gap-3">
              <StageIndicator stage={stage} index={index} />
              <span className="min-w-0 flex-1">
                <b className="block text-body font-semibold text-ink">{stage.name}</b>
                <span className="block text-footnote text-ink-tertiary">
                  {stage.log ?? hintOf(stage.key)}
                </span>
              </span>
              <span className="shrink-0 text-meta text-ink-secondary">
                {stageStatusLabel(stage.status)}
              </span>
            </li>
          ))}
        </ol>

        <p className="min-h-11 rounded-md bg-soft px-3 py-2 text-footnote text-ink-secondary">
          {logLine}
        </p>

        {error ? <ErrorState message={error} /> : null}

        {settled ? (
          <button type="button" className={buttonClass({ variant: "secondary", size: "sm" })} onClick={() => void retry()} disabled={busy}>
            重新执行
          </button>
        ) : null}

        {failedStage ? (
          <p className={noticeClass("danger")}>
            第 {plan.findIndex((entry) => entry.key === failedStage.key) + 1} 段「{failedStage.name}」没有通过，
            后续阶段没有开始。
          </p>
        ) : null}
      </div>
    </div>
  );
}
