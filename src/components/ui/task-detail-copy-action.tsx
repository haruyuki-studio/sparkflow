"use client";

/**
 * 右栏「配套文案」面板的手动生成入口：手动补齐（PRD AC-06-6）与生成失败后的重新生成（PRD MUST 6）。
 *
 * 任务还没完成时不出现：后端 `enqueueCopyDoc` 同样要求任务已是 done。点一下排一次队，
 * 队列由文案 worker 消费，生成完再让服务端把右栏重渲染出来。自动生成走 `approveTask`
 * 里那一个接线点，不在页面上另开一条路径；`label` 让失败场景把按钮文案换成「重新生成」。
 */
import { useState } from "react";
import { useRouter } from "next/navigation";

import { fetchJson } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import { buttonClass } from "@/components/ui/styles";

/** 文案 worker 一轮 1 秒，这里放宽到 1.5 秒一次、最多等一分钟。 */
const POLL_INTERVAL_MS = 1500;
const POLL_LIMIT = 40;

export function TaskDetailCopyAction({
  taskId,
  label = "生成文案",
}: {
  taskId: string;
  /** 按钮文案：默认「生成文案」，生成失败后重试时传「重新生成」。 */
  label?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  /** 等到文案落库就返回 true；等满上限还没出来就返回 false，让调用处说清还在生成。 */
  async function waitForCopy(): Promise<boolean> {
    for (let attempt = 0; attempt < POLL_LIMIT; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      try {
        const data = await fetchJson<{ copy: unknown }>(`/api/tasks/${taskId}`);
        if (data.copy) return true;
      } catch {
        // 读失败不代表生成失败，再等下一轮。
      }
    }
    return false;
  }

  async function submit(): Promise<void> {
    setBusy(true);
    try {
      await fetchJson(`/api/tasks/${taskId}/copy-doc`, { method: "POST", body: "{}" });
      toast.show("已开始生成文案", { tone: "success" });
      if (await waitForCopy()) {
        toast.show("文案已生成", { tone: "success" });
      } else {
        // 等满了还没出来：把「还在生成」说出来，别让按钮莫名其妙又变回可点。
        toast.show("文案还在生成，稍后刷新页面看看", { tone: "info" });
      }
      router.refresh();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "生成文案失败", { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={buttonClass({ variant: "secondary", size: "sm" })}
      onClick={() => void submit()}
      disabled={busy}
      data-testid="generate-copy"
    >
      {busy ? "生成中…" : label}
    </button>
  );
}
