"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { fetchJson } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import { buttonClass, noticeClass } from "@/components/ui/styles";
import { COPY_JOB_POLL_INTERVAL_MS } from "@/modules/copy/constants";
import type { CopyJobView } from "@/modules/copy/service";

import { COPY_PAGE_COPY } from "./copy-page-copy";

/**
 * 「重新生成」按钮（docs/prd/06-copy.md MUST 5、MUST 6）。
 *
 * 生成只入队（接口返回 202），模型调用在 worker 里，所以点完不看返回值，
 * 而是等清单刷新：`copy_job` 还在排队或执行中时按 `COPY_JOB_POLL_INTERVAL_MS` 的节奏
 * 重新取一次服务端渲染，文案落库后状态变成「没在跑」自然停下。
 *
 * 失败不做自动重试：原因由服务端写在 `job.message` 上，页面摆出原因，人确认后点这里重来
 * （MUST 6：失败可见，不显示半份文案）。
 */
export interface CopyGenerateButtonProps {
  taskId: string;
  /** 当前生成任务的状态；没点过生成时是 null。 */
  job: CopyJobView | null;
  /** 按钮文案，默认「生成文案」；失败后重试时传「重新生成」。 */
  label?: string;
}

function isQueued(job: CopyJobView | null): boolean {
  return job?.status === "pending" || job?.status === "running";
}

export function CopyGenerateButton({ taskId, job, label }: CopyGenerateButtonProps) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queued = isQueued(job);
  const text = label ?? COPY_PAGE_COPY.generate;

  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(() => router.refresh(), COPY_JOB_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [queued, router]);

  async function generate(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await fetchJson<{ job: CopyJobView }>(`/api/tasks/${taskId}/copy-doc`, { method: "POST" });
      toast.show(`${text}已提交`, { tone: "success" });
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "提交生成失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        className={buttonClass({ variant: "secondary", size: "sm" })}
        onClick={() => void generate()}
        disabled={busy || queued}
        data-testid="copy-generate-button"
      >
        {queued ? COPY_PAGE_COPY.generating : text}
      </button>
      {error ? <p className={noticeClass("danger")}>{error}</p> : null}
    </div>
  );
}
