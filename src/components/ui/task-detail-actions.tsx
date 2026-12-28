"use client";

/**
 * 任务详情底部的动作条（`docs/prd/03-tasks.md`「底部动作」、`docs/design/workbench.md` §7.4）。
 *
 * 出现哪些按钮由 `detailActions` 按状态算，这里只负责把点击变成一次接口调用：
 * 通过走 `POST /approve`，重做走 `POST /runs`，删除走 `DELETE /api/tasks/[id]`，
 * 继续配置走 `PATCH /api/tasks/[id]`。状态一律由服务端改，界面不自己写（PRD MUST 5）。
 */
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { fetchJson } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import {
  CHECKBOX_CLASS,
  DIALOG_TITLE_CLASS,
  FIELD_CLASS,
  HINT_CLASS,
  LABEL_CLASS,
  OVERLAY_CLASS,
  SELECT_CLASS,
  TEXTAREA_CLASS,
  buttonClass,
  dialogClass,
} from "@/components/ui/styles";
import {
  deleteConfirmOf,
  detailActions,
  type DetailAction,
} from "@/components/ui/task-detail-labels";
import {
  TASK_MATERIALS,
  TASK_OUTPUT_SIZES,
  TASK_RATIOS,
  TASK_SCENE_STYLES,
  TASK_SCENE_STYLE_PURPOSES,
} from "@/modules/task/schema";
import type { TaskView } from "@/modules/task/service";
import { REVIEW_DIRECTIONS } from "@/modules/validation/constants";

type Panel = "none" | "delete" | "rework" | "params";

export interface TaskDetailActionsProps {
  task: TaskView;
  allPassed: boolean;
}

export function TaskDetailActions({ task, allPassed }: TaskDetailActionsProps) {
  const router = useRouter();
  const toast = useToast();
  const [panel, setPanel] = useState<Panel>("none");
  const [busy, setBusy] = useState(false);

  const actions = detailActions({ status: task.status, allPassed });

  async function run(action: DetailAction["id"]): Promise<void> {
    if (action === "delete" || action === "rework" || action === "continue") {
      setPanel(action === "continue" ? "params" : action);
      return;
    }

    setBusy(true);
    try {
      await fetchJson(`/api/tasks/${task.id}/approve`, { method: "POST", body: "{}" });
      toast.show(action === "approve" ? "已通过并完成" : "已仍然通过", { tone: "success" });
      router.refresh();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "操作失败", { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div
        className="flex flex-wrap items-center justify-end gap-2 rounded-lg border border-line bg-panel px-3.5 py-2.5 shadow-card"
        data-testid="detail-actions"
      >
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            className={buttonClass({ variant: action.variant })}
            data-testid={`detail-action-${action.id}`}
            disabled={busy}
            onClick={() => void run(action.id)}
          >
            {action.label}
          </button>
        ))}
      </div>

      {panel === "delete" ? (
        <DeleteDialog
          task={task}
          onClose={() => setPanel("none")}
          onDone={() => {
            toast.show("任务已删除", { tone: "success" });
            router.replace("/tasks");
            router.refresh();
          }}
        />
      ) : null}

      {panel === "rework" ? (
        <ReworkDialog task={task} onClose={() => setPanel("none")} />
      ) : null}

      {panel === "params" ? (
        <ParamsDialog task={task} onClose={() => setPanel("none")} />
      ) : null}
    </>
  );
}

function Dialog({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={OVERLAY_CLASS} role="presentation">
      <div role="dialog" aria-modal="true" aria-label={label} className={dialogClass({ width: "md" })}>
        {children}
      </div>
    </div>
  );
}

function DialogButtons({
  confirmLabel,
  busy,
  danger = false,
  onCancel,
  onConfirm,
  testId,
}: {
  confirmLabel: string;
  busy: boolean;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  testId: string;
}) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" className={buttonClass({ variant: "ghost" })} onClick={onCancel} disabled={busy}>
        取消
      </button>
      <button
        type="button"
        className={buttonClass({ variant: danger ? "danger" : "primary" })}
        onClick={onConfirm}
        disabled={busy}
        data-testid={testId}
      >
        {confirmLabel}
      </button>
    </div>
  );
}

/** 删除的二次确认（PRD MUST 7）：文案由 `deleteConfirmOf` 给，这里只摆版面。 */
function DeleteDialog({
  task,
  onClose,
  onDone,
}: {
  task: TaskView;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const confirm = deleteConfirmOf(task.title);

  async function submit(): Promise<void> {
    setBusy(true);
    try {
      await fetchJson(`/api/tasks/${task.id}`, { method: "DELETE" });
      onDone();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "删除失败", { tone: "danger" });
      setBusy(false);
    }
  }

  return (
    <Dialog label={confirm.title}>
      <h2 className={DIALOG_TITLE_CLASS}>{confirm.title}</h2>
      <p className="text-body text-ink-secondary" data-testid="delete-confirm-text">
        {confirm.description}
      </p>
      <DialogButtons
        confirmLabel={confirm.confirmLabel}
        danger
        busy={busy}
        onCancel={onClose}
        onConfirm={() => void submit()}
        testId="delete-confirm-button"
      />
    </Dialog>
  );
}

/** 「按建议重做」：挑方向 + 写一句备注，交给 `POST /runs` 开新一轮执行。 */
function ReworkDialog({ task, onClose }: { task: TaskView; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [directions, setDirections] = useState<string[]>([]);
  const [note, setNote] = useState("");

  function toggle(direction: string): void {
    setDirections((current) =>
      current.includes(direction)
        ? current.filter((entry) => entry !== direction)
        : [...current, direction],
    );
  }

  async function submit(): Promise<void> {
    setBusy(true);
    try {
      await fetchJson(`/api/tasks/${task.id}/runs`, {
        method: "POST",
        body: JSON.stringify({ directions, note }),
      });
      toast.show("已发起重做", { tone: "success" });
      onClose();
      router.refresh();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "重做失败", { tone: "danger" });
      setBusy(false);
    }
  }

  return (
    <Dialog label="按建议重做">
      <h2 className={DIALOG_TITLE_CLASS}>按建议重做</h2>
      <p className="text-body text-ink-secondary">
        挑要改的方向，再写一句想怎么改。参数保持不动（PRD MUST NOT 1）。
      </p>

      <fieldset className={FIELD_CLASS}>
        <legend className={LABEL_CLASS}>改动方向</legend>
        <div className="flex flex-wrap gap-3">
          {REVIEW_DIRECTIONS.map((direction) => (
            <label key={direction} className="flex items-center gap-1.5 text-body text-ink">
              <input
                type="checkbox"
                className={CHECKBOX_CLASS}
                checked={directions.includes(direction)}
                onChange={() => toggle(direction)}
              />
              {direction}
            </label>
          ))}
        </div>
        <span className={HINT_CLASS}>一个方向都不挑也可以，那就按现有建议整轮重做。</span>
      </fieldset>

      <label className={FIELD_CLASS}>
        <span className={LABEL_CLASS}>备注</span>
        <textarea
          className={TEXTAREA_CLASS}
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>

      <DialogButtons
        confirmLabel="开始重做"
        busy={busy}
        onCancel={onClose}
        onConfirm={() => void submit()}
        testId="rework-submit"
      />
    </Dialog>
  );
}

/** 「继续配置」：草稿任务的五项参数重填一遍，走 PATCH 落库。 */
function ParamsDialog({ task, onClose }: { task: TaskView; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [ratio, setRatio] = useState(task.ratio ?? TASK_RATIOS[0]);
  const [material, setMaterial] = useState(task.material ?? TASK_MATERIALS[0]);
  const [outputSize, setOutputSize] = useState(task.outputSize ?? TASK_OUTPUT_SIZES[0]);
  const [sceneStyle, setSceneStyle] = useState(task.sceneStyle ?? "");
  const [unifyLight, setUnifyLight] = useState(task.unifyLight ?? true);

  // 场景风格只在贴图合成与生成场景里存在，与建任务时的槽位口径同一个常量。
  const hasSceneStyle = (TASK_SCENE_STYLE_PURPOSES as readonly string[]).includes(task.purpose);

  async function submit(): Promise<void> {
    setBusy(true);
    try {
      await fetchJson(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          ratio,
          material,
          outputSize,
          unifyLight,
          ...(hasSceneStyle && sceneStyle ? { sceneStyle } : {}),
        }),
      });
      toast.show("参数已更新", { tone: "success" });
      onClose();
      router.refresh();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "更新参数失败", { tone: "danger" });
      setBusy(false);
    }
  }

  return (
    <Dialog label="继续配置">
      <h2 className={DIALOG_TITLE_CLASS}>继续配置</h2>
      <p className="text-body text-ink-secondary">草稿任务还能改参数；一执行就固化了。</p>

      <label className={FIELD_CLASS}>
        <span className={LABEL_CLASS}>比例</span>
        <select className={SELECT_CLASS} value={ratio} onChange={(event) => setRatio(event.target.value)}>
          {TASK_RATIOS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>

      <label className={FIELD_CLASS}>
        <span className={LABEL_CLASS}>材质质感</span>
        <select className={SELECT_CLASS} value={material} onChange={(event) => setMaterial(event.target.value)}>
          {TASK_MATERIALS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>

      <label className={FIELD_CLASS}>
        <span className={LABEL_CLASS}>输出尺寸</span>
        <select
          className={SELECT_CLASS}
          value={outputSize}
          onChange={(event) => setOutputSize(event.target.value)}
        >
          {TASK_OUTPUT_SIZES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>

      {hasSceneStyle ? (
        <label className={FIELD_CLASS}>
          <span className={LABEL_CLASS}>场景风格</span>
          <select
            className={SELECT_CLASS}
            value={sceneStyle}
            onChange={(event) => setSceneStyle(event.target.value)}
          >
            <option value="">不指定</option>
            {TASK_SCENE_STYLES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <label className="flex items-center gap-2 text-body text-ink">
        <input
          type="checkbox"
          className={CHECKBOX_CLASS}
          checked={unifyLight}
          onChange={(event) => setUnifyLight(event.target.checked)}
        />
        统一光影
      </label>

      <DialogButtons
        confirmLabel="保存"
        busy={busy}
        onCancel={onClose}
        onConfirm={() => void submit()}
        testId="params-submit"
      />
    </Dialog>
  );
}
