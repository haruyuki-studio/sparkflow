"use client";

/**
 * 设置页最后一块：演示数据（docs/prd/07-settings.md「页面结构」第 7 项、SHOULD）。
 *
 * 重置是不可撤销的破坏性操作：按钮先开二次确认，确认文案逐项写清会删掉什么
 * （素材、任务、成品图记录、自检与评审、配套文案），说清哪些不动（网关、绑定、规则、默认参数）。
 *
 * 删除本身在服务端（`./actions.ts`），这里只管确认与结果反馈。服务端动作返回结果对象、
 * 不抛错：生产构建会把抛出的错误消息换成一段英文框架文案，界面就没法说清发生了什么。
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { resetDemoData } from "@/app/(app)/settings/actions";
import { Panel } from "@/components/ui/Panel";
import {
  buttonClass,
  DIALOG_TITLE_CLASS,
  dialogClass,
  HINT_CLASS,
  noticeClass,
  OVERLAY_CLASS,
} from "@/components/ui/styles";

type NoticeTone = "positive" | "danger";

interface Notice {
  tone: NoticeTone;
  text: string;
}

const RESET_DIALOG_TITLE = "重置演示数据？";

const RESET_DIALOG_LINES = [
  "会删除素材库里的全部素材、全部任务，以及任务产生的成品图记录、自检结果、评审与配套文案。删除后无法恢复。",
  "外观、模型网关、Agent 绑定、通用规则与默认参数都会保留。",
];

export function DemoDataSection() {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  function close() {
    if (busy) return;
    setConfirming(false);
  }

  async function confirm() {
    setBusy(true);
    setNotice(null);
    try {
      const result = await resetDemoData();
      if (!result.ok) {
        // 弹窗不关：让用户读完原因后可以直接重试。
        setNotice({ tone: "danger", text: result.message });
        return;
      }
      setNotice({
        tone: "positive",
        text: `已重置：删除 ${result.tasks} 个任务、${result.assets} 个素材。`,
      });
      setConfirming(false);
      router.refresh();
    } catch {
      // 动作自己返回结果，走到这里是请求本身失败（断网、会话过期等）：不给用户看框架报错。
      setNotice({ tone: "danger", text: "重置失败，请再试一次。" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="演示数据" description="把工作台恢复成清空状态，用来重新开始一轮试用">
      <div className="space-y-3">
        <p className={HINT_CLASS}>
          重置会清空素材库、任务，以及任务产生的成品图记录与配套文案。网关、Agent
          绑定、规则与默认参数不受影响。
        </p>
        {notice && !(confirming && notice.tone === "danger") ? (
          <p className={noticeClass(notice.tone)} data-testid="demo-reset-result">
            {notice.text}
          </p>
        ) : null}
        <button
          type="button"
          data-testid="demo-reset"
          className={buttonClass({ variant: "danger" })}
          onClick={() => {
            setNotice(null);
            setConfirming(true);
          }}
        >
          重置演示数据
        </button>
      </div>

      {confirming ? (
        <div className={OVERLAY_CLASS} role="presentation" onClick={close}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={RESET_DIALOG_TITLE}
            className={dialogClass({ width: "md" })}
            onClick={(event) => event.stopPropagation()}
          >
            <h2 className={DIALOG_TITLE_CLASS}>{RESET_DIALOG_TITLE}</h2>
            {RESET_DIALOG_LINES.map((line) => (
              <p key={line} className="text-body text-ink-secondary">
                {line}
              </p>
            ))}
            {notice && notice.tone === "danger" ? (
              <p className={noticeClass("danger")} data-testid="demo-reset-error">
                {notice.text}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className={buttonClass({ variant: "secondary" })}
                disabled={busy}
                onClick={close}
              >
                取消
              </button>
              <button
                type="button"
                data-testid="demo-reset-confirm"
                className={buttonClass({ variant: "danger" })}
                disabled={busy}
                onClick={confirm}
              >
                {busy ? "正在重置…" : "确认重置"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
