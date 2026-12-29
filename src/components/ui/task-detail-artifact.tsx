"use client";

/**
 * 任务详情的成品图面板（docs/design/workbench.md §7.4「成品图」、`docs/prd/03-tasks.md`）。
 *
 * 界面只读执行结果、不写任务状态（PRD MUST 5）：进行中显示进度，跑完显示成品图与接缝落差条。
 * 轮询只发生在执行还没结束的时候；一旦落定就 `router.refresh()` 让服务端把自检与动作重新算一遍 ——
 * 这样「自检结论」只有服务端一个来源，界面不会自己拼一个「看起来通过」的状态。
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { fetchJson } from "@/components/api";
import { Panel } from "@/components/ui/Panel";
import { failureMessageOf } from "@/components/ui/failure-message";
import { buttonClass, chipClass, noticeClass } from "@/components/ui/styles";
import { aspectRatioOf, seamNoteOf } from "@/components/ui/task-detail-labels";
import type { RunDetail } from "@/modules/pipeline/service";
import type { ValidationSeamView } from "@/modules/validation/service";

/** 预览取 960 宽：够看清接缝，又不必拉原图（与向导第 3 步同一档）。 */
const PREVIEW_WIDTH = 960;
const POLL_INTERVAL_MS = 1000;

function isActive(status: string): boolean {
  return status === "pending" || status === "running";
}

export interface TaskDetailArtifactProps {
  taskId: string;
  /** 用途只用来决定预览框比例与平铺开关，取值来自 `TASK_PURPOSES`。 */
  purpose: string;
  ratio: string | null;
  /** 最近一次执行；没执行过时是 null。 */
  initialRun: RunDetail | null;
  /** 这个任务已完成执行留下的成品图总数；少于两张就合成不了商品长图。 */
  artifactCount: number;
  seam: ValidationSeamView | null;
}

export function TaskDetailArtifact({
  taskId,
  purpose,
  ratio,
  initialRun,
  artifactCount,
  seam,
}: TaskDetailArtifactProps) {
  const router = useRouter();
  const [run, setRun] = useState<RunDetail | null>(initialRun);
  /** 四方连续的平铺预览：单张看构图，3×3 看接缝。 */
  const [tiled, setTiled] = useState(false);
  /** 商品长图按需展开：不点就不合成，省掉一次整图的读盘与解码。 */
  const [longImageOpen, setLongImageOpen] = useState(false);

  const active = run ? isActive(run.status) : false;

  useEffect(() => {
    if (!active) return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll(): Promise<void> {
      try {
        const data = await fetchJson<{ runs: RunDetail[] }>(`/api/tasks/${taskId}/runs`);
        if (stopped) return;
        const latest = data.runs[0] ?? null;
        setRun(latest);
        if (latest && isActive(latest.status)) {
          timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
          return;
        }
        // 落定了：自检、评审与底部动作都交给服务端重算。
        router.refresh();
      } catch {
        if (stopped) return;
        // 一次读失败不等于执行结束，下一轮接着读，进度不会永久冻结。
        timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
      }
    }

    timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, taskId, router]);

  const artifact = run?.artifact ?? null;
  const progress = run?.progress ?? null;
  const seamless = purpose === "seamless";
  // 长图是「多张成品图」的派生物：一张不叫长图，按钮置灰并把原因写在面板里。
  const canComposeLongImage = artifactCount >= 2;
  const longImageUrl = `/api/tasks/${taskId}/long-image`;
  const seamNote = seamless ? seamNoteOf(seam) : null;
  const failedStage = run?.stages.find((stage) => stage.status === "failed") ?? null;
  // 失败原因与向导第 3 步说同一句（MKACG-1086 AC-2）：详情页也要说清为什么没出图。
  const failureMessage =
    run?.status === "failed"
      ? (failureMessageOf(run.error) ?? failureMessageOf(failedStage?.error))
      : null;
  const actions = (
    <>
      {artifact ? (
        <a
          className={buttonClass({ variant: "secondary", size: "sm" })}
          href={artifact.url}
          download
          data-testid="artifact-download"
        >
          下载成品图
        </a>
      ) : null}
      {seamless && artifact ? (
        <>
          <button
            type="button"
            className={chipClass(!tiled)}
            aria-pressed={!tiled}
            onClick={() => setTiled(false)}
          >
            单张
          </button>
          <button
            type="button"
            className={chipClass(tiled)}
            aria-pressed={tiled}
            onClick={() => setTiled(true)}
          >
            3×3 平铺
          </button>
        </>
      ) : null}
      <button
        type="button"
        className={buttonClass({ variant: "secondary", size: "sm" })}
        disabled={!canComposeLongImage}
        aria-expanded={canComposeLongImage && longImageOpen}
        onClick={() => setLongImageOpen((open) => !open)}
        data-testid="long-image-generate"
      >
        {longImageOpen ? "收起长图" : "生成商品长图"}
      </button>
    </>
  );

  return (
    <Panel title="成品图" actions={actions} testId="artifact-panel">
      <div className="mx-auto w-full max-w-[480px]">
        <div
          className="overflow-hidden rounded-lg border border-line bg-soft"
          style={{ aspectRatio: aspectRatioOf(purpose, ratio) }}
          data-testid="artifact-frame"
        >
          {artifact ? (
            tiled ? (
              <div
                role="img"
                aria-label="成品图三乘三平铺预览"
                className="h-full w-full"
                style={{
                  backgroundImage: `url("${artifact.url}?w=${PREVIEW_WIDTH}")`,
                  backgroundSize: "33.3333%",
                  backgroundRepeat: "repeat",
                  backgroundPosition: "center",
                }}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- 鉴权读盘经接口，next/image 拿不到会话
              <img
                src={`${artifact.url}?w=${PREVIEW_WIDTH}`}
                alt="成品图"
                className="h-full w-full object-contain"
              />
            )
          ) : (
            <span className="flex h-full items-center justify-center px-4 text-center text-footnote text-ink-tertiary">
              {active ? "正在生成" : "还没有成品图"}
            </span>
          )}
        </div>

        {artifact && !canComposeLongImage ? (
          <p className="mt-2 text-footnote text-ink-tertiary" data-testid="long-image-hint">
            至少要两张成品图才能合成商品长图
          </p>
        ) : null}

        {canComposeLongImage && longImageOpen ? (
          <div className="mt-3 space-y-2">
            <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-line bg-soft">
              {/* eslint-disable-next-line @next/next/no-img-element -- 鉴权读盘经接口，next/image 拿不到会话 */}
              <img
                src={`${longImageUrl}?w=${PREVIEW_WIDTH}`}
                alt="商品长图"
                className="w-full"
                data-testid="long-image-preview"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-footnote text-ink-tertiary">商品长图 · 按执行顺序拼接</span>
              <a
                className={buttonClass({ variant: "secondary", size: "sm" })}
                href={longImageUrl}
                download="商品长图.png"
                data-testid="long-image-download"
              >
                下载长图
              </a>
            </div>
          </div>
        ) : null}
      </div>

      {failureMessage ? (
        <p className={`mt-3 ${noticeClass("danger")}`} data-testid="task-detail-error">
          {failureMessage}
        </p>
      ) : null}

      {active && progress ? (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between text-footnote text-ink-secondary">
            <span>
              {progress.currentName ?? "正在生成"}
              {run ? ` · 第 ${run.attempt} 次执行` : null}
            </span>
            <span className="tabular-nums">{progress.percent}%</span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-soft"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
            aria-label="执行进度"
          >
            <span
              className="block h-full rounded-full bg-accent-strong"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      ) : null}

      {seamNote ? (
        <p className={`mt-3 ${noticeClass(seamNote.tone)}`} data-testid="seam-note">
          {seamNote.text}
        </p>
      ) : null}
    </Panel>
  );
}
