"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { fetchJson } from "@/components/api";
import { Panel } from "@/components/ui/Panel";
import { Pill } from "@/components/ui/Pill";
import { Icon } from "@/components/ui/icons";
import { HINT_CLASS, buttonClass, noticeClass } from "@/components/ui/styles";
import { statusPillTone } from "@/components/ui/task-detail-labels";
import {
  TASK_BATCH_PURPOSES,
  TASK_PARAM_DEFAULTS,
  TASK_SCENE_STYLES,
  TASK_SCENE_STYLE_PURPOSES,
  TASK_STEPS,
  taskOutputSizeSchema,
  type TaskAssetRole,
  type TaskCategory,
  type TaskMaterial,
  type TaskPurpose,
  type TaskRatio,
  type TaskSceneStyle,
  type TaskSurface,
} from "@/modules/task/schema";
import { missingSlots, requiredSlots, slotLabel } from "@/modules/task/slots";
import { buildTaskSummaryRows, type TaskSummaryRow } from "@/modules/task/summary";
import type { TaskView } from "@/modules/task/service";
import type { AssetView } from "@/modules/asset/service";

import { RunStep } from "./run-step";
import { WizardParamsStep } from "./wizard-params-step";
import { WizardPurposeStep } from "./wizard-purpose-step";
import type { WizardAsset, WizardDefaults, WizardRule, WizardSlots } from "./wizard-types";

/**
 * 新建任务向导（`docs/design/workbench.md` §7.5，`docs/prd/03-tasks.md` MUST 1–5）。
 *
 * 五步流程里本节点只做前两步：素材与用途、确认参数。第 3 步「执行」的界面归执行节点，
 * 这里只留挂载点；创建成功后地址变成 `?task=<id>`，页面按这个参数渲染已建任务的摘要。
 *
 * 状态只存在这一处：步骤、用途、槽位、五项参数。参数在第 2 步一次提交，
 * 提交后不再有改参数的入口（MUST 4），所以没有「保存草稿」这类中间态。
 */
export interface TaskWizardProps {
  assets: WizardAsset[];
  defaults: WizardDefaults;
  rules: WizardRule[];
  initialPurpose?: TaskPurpose;
  initialAssetId?: string;
  /** 已创建的任务：有它就渲染第 3 步，不再渲染表单。 */
  task?: TaskView | null;
}

export function TaskWizard(props: TaskWizardProps) {
  if (props.task) return <TaskCreated task={props.task} />;
  return <TaskDraftWizard {...props} />;
}

function StepBar({ current }: { current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-label="五步流程">
      {TASK_STEPS.map((label, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li
            key={label}
            aria-current={active ? "step" : undefined}
            className="flex items-center gap-2"
          >
            <span
              aria-hidden="true"
              className={[
                "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-badge font-semibold",
                active
                  ? "bg-accent-strong text-on-inverse"
                  : done
                    ? "bg-positive-soft text-positive"
                    : "border border-line-strong bg-panel text-ink-tertiary",
              ].join(" ")}
            >
              {done ? <Icon name="check" className="h-3 w-3" /> : index + 1}
            </span>
            <span className={active ? "text-label font-semibold text-ink" : "text-label text-ink-tertiary"}>
              {label}
            </span>
            {index < TASK_STEPS.length - 1 ? (
              <span aria-hidden="true" className="text-caption text-ink-tertiary">
                ·
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function TaskDraftWizard({
  assets,
  defaults,
  rules,
  initialPurpose,
  initialAssetId,
}: TaskWizardProps) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [purpose, setPurpose] = useState<TaskPurpose | null>(initialPurpose ?? null);
  const [slots, setSlots] = useState<WizardSlots>(() => {
    if (!initialPurpose || !initialAssetId) return {};
    const asset = assets.find((item) => item.id === initialAssetId);
    if (!asset || !requiredSlots(initialPurpose).includes(asset.kind)) return {};
    return { [asset.kind]: [asset.id] };
  });
  const [ratio, setRatio] = useState<TaskRatio>(defaults.ratio);
  const [material, setMaterial] = useState<TaskMaterial>(defaults.material);
  const [outputSize, setOutputSize] = useState<string>(defaults.outputSize);
  /** 输出尺寸不合规时在输入框下面原位提示（F-08）。 */
  const [outputSizeError, setOutputSizeError] = useState<string | null>(null);
  const [sceneStyle, setSceneStyle] = useState<TaskSceneStyle>(TASK_SCENE_STYLES[0]);
  const [category, setCategory] = useState<TaskCategory>(TASK_PARAM_DEFAULTS.category);
  const [surface, setSurface] = useState<TaskSurface>(TASK_PARAM_DEFAULTS.surface);
  const [unifyLight, setUnifyLight] = useState<boolean>(TASK_PARAM_DEFAULTS.unifyLight);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 页面初始带的素材 + 这次在弹窗里就地上传的素材，槽位卡与参数摘要都按它查名字和缩略图。 */
  const [assetList, setAssetList] = useState<WizardAsset[]>(assets);

  const filled = Object.entries(slots).flatMap(([role, ids]) =>
    ids && ids.length > 0 ? [role as TaskAssetRole] : [],
  );
  const missing = purpose ? missingSlots(purpose, filled) : [];
  const ready = purpose !== null && missing.length === 0;
  const blockedReason = purpose
    ? `还缺${missing.map(slotLabel).join("与")}`
    : "先选一个用途";

  /** 这次要提交的素材，按槽位顺序排：批量接口按这个顺序建任务。 */
  const pickedIds = purpose ? requiredSlots(purpose).flatMap((role) => slots[role] ?? []) : [];
  /** 单槽位用途可以勾多张；贴图合成有两格，一格一张。 */
  const multiple = purpose !== null && TASK_BATCH_PURPOSES.includes(purpose);
  /** 勾了不止一张同类素材：走批量接口，建 N 个参数相同的任务（F-04）。 */
  const batch = multiple && pickedIds.length > 1;

  function choosePurpose(next: TaskPurpose) {
    setPurpose(next);
    // 换用途时只保留新用途要的槽位：留着别的格会让人以为已经配齐。
    // 贴图合成一格只放一张：从可多选的用途带过来的余量截掉，否则槽位卡显示「等 N 张」
    // 而单条提交只取第一张（同一条目的素材数不该自相矛盾）。
    setSlots((current) => {
      const kept: WizardSlots = {};
      const single = !TASK_BATCH_PURPOSES.includes(next);
      for (const role of requiredSlots(next)) {
        const assetIds = current[role];
        if (assetIds?.length) kept[role] = single ? assetIds.slice(0, 1) : assetIds;
      }
      return kept;
    });
    setError(null);
  }

  /**
   * 弹窗按「确定」才写回槽位：单槽位用途可多张，贴图合成每格只放一张（多传也只留第一张）。
   */
  function selectAssets(role: TaskAssetRole, assetIds: string[]) {
    setSlots((current) => ({
      ...current,
      [role]: multiple ? assetIds : assetIds.slice(0, 1),
    }));
  }

  /**
   * 弹窗里上传成功的新素材：先加进候选；类型与槽位要的一致才写进当前槽位。
   *
   * 上传弹窗里的「素材类型」预选成槽位类型但还能改：改成别的类型就只进候选、不塞进这个槽位
   * （`docs/prd/03-tasks.md` MUST 3：槽位只放该类型的素材），返回一句提示让弹窗留在原地说明；
   * 真的写进槽位时返回 `null`。
   */
  function uploadAssetToSlot(role: TaskAssetRole, uploaded: AssetView): string | null {
    const asset: WizardAsset = {
      id: uploaded.id,
      name: uploaded.name,
      kind: uploaded.kind,
      kindLabel: uploaded.kindLabel,
      imageUrl: uploaded.imageUrl,
    };
    setAssetList((current) => [asset, ...current.filter((item) => item.id !== asset.id)]);
    if (uploaded.kind !== role) {
      return `「${asset.name}」是${asset.kindLabel}，没放进${slotLabel(role)}；已加进素材，请到${asset.kindLabel}的槽位里选它。`;
    }
    setSlots((current) => {
      const selected = current[role] ?? [];
      const next = !multiple
        ? [asset.id]
        : selected.includes(asset.id)
          ? selected
          : [...selected, asset.id];
      return { ...current, [role]: next };
    });
    return null;
  }

  /** 改输出尺寸：换了值就把上一次的尺寸提示收掉。 */
  function chooseOutputSize(next: string) {
    setOutputSize(next);
    setOutputSizeError(null);
  }

  async function submit() {
    if (!purpose) return;
    // 输出尺寸提交前按接口同一条规则校验：不合规就在原位提示，不发请求（F-08）。
    const sized = taskOutputSizeSchema.safeParse(outputSize);
    if (!sized.success) {
      setOutputSizeError(sized.error.issues[0]?.message ?? "输出尺寸不在可选范围内");
      return;
    }
    setOutputSizeError(null);
    setSubmitting(true);
    setError(null);
    try {
      const params = {
        purpose,
        ratio,
        material,
        outputSize: sized.data,
        category,
        ...(TASK_SCENE_STYLE_PURPOSES.includes(purpose) ? { sceneStyle, surface } : {}),
        unifyLight,
      };

      // 勾了多张同类素材：一次提交建 N 个参数相同的任务，成功后退回列表看这批任务。
      if (batch) {
        const created = await fetchJson<{ taskIds: string[] }>("/api/tasks/batch", {
          method: "POST",
          body: JSON.stringify({ ...params, assetIds: pickedIds }),
        });
        router.push(`/tasks?created=${created.taskIds.length}`);
        return;
      }

      const refs = requiredSlots(purpose).flatMap((role) => {
        const assetId = slots[role]?.[0];
        return assetId ? [{ role, assetId }] : [];
      });
      const data = await fetchJson<{ task: TaskView }>("/api/tasks", {
        method: "POST",
        body: JSON.stringify({ ...params, assetIds: refs }),
      });
      router.replace(`/tasks/new?task=${data.task.id}`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "创建任务失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="task-wizard">
      <StepBar current={step - 1} />

      {error ? <p className={noticeClass("danger")}>{error}</p> : null}

      {step === 1 || !purpose ? (
        <WizardPurposeStep
          assets={assetList}
          rules={rules}
          purpose={purpose}
          slots={slots}
          onChoosePurpose={choosePurpose}
          onSelectAssets={selectAssets}
          onUploadAsset={uploadAssetToSlot}
        />
      ) : (
        <WizardParamsStep
          purpose={purpose}
          assets={assetList}
          slots={slots}
          ratio={ratio}
          material={material}
          outputSize={outputSize}
          category={category}
          surface={surface}
          sceneStyle={sceneStyle}
          unifyLight={unifyLight}
          onRatio={setRatio}
          onMaterial={setMaterial}
          outputSizeError={outputSizeError}
          onOutputSize={chooseOutputSize}
          onCategory={setCategory}
          onSurface={setSurface}
          onSceneStyle={setSceneStyle}
          onUnifyLight={setUnifyLight}
        />
      )}

      <div className="flex flex-col items-stretch gap-2 min-[720px]:flex-row min-[720px]:items-start min-[720px]:justify-between">
        {step === 1 ? (
          <Link
            href="/tasks"
            className={buttonClass({ variant: "secondary", className: "w-full min-[720px]:w-auto" })}
          >
            取消
          </Link>
        ) : (
          <button
            type="button"
            className={buttonClass({ variant: "secondary", className: "w-full min-[720px]:w-auto" })}
            onClick={() => setStep(1)}
          >
            <Icon name="back" className="h-4 w-4" />
            上一步
          </button>
        )}

        <div className="flex flex-col gap-1 min-[720px]:items-end">
          {step === 1 ? (
            <button
              type="button"
              className={buttonClass({ variant: "primary", className: "w-full min-[720px]:w-auto" })}
              disabled={!ready}
              onClick={() => setStep(2)}
              data-testid="wizard-next"
            >
              {multiple && pickedIds.length > 0 ? `下一步（已选 ${pickedIds.length} 张）` : "下一步"}
            </button>
          ) : (
            <button
              type="button"
              className={buttonClass({ variant: "primary", className: "w-full min-[720px]:w-auto" })}
              disabled={submitting}
              onClick={submit}
              data-testid="wizard-submit"
            >
              <Icon name="play" className="h-4 w-4" />
              {submitting ? "正在创建…" : batch ? `创建 ${pickedIds.length} 个任务` : "开始执行"}
            </button>
          )}
          {step === 1 && !ready ? <p className={HINT_CLASS}>{blockedReason}</p> : null}
        </div>
      </div>
    </div>
  );
}

/** 已建任务：第 3 步「执行」，进度与四段日志由执行节点渲染（§7.5 第 3 步）。 */
function TaskCreated({ task }: { task: TaskView }) {
  const router = useRouter();
  const rows: TaskSummaryRow[] = buildTaskSummaryRows({
    purpose: task.purpose as TaskPurpose,
    ratio: task.ratio ?? "—",
    outputSize: task.outputSize ?? "—",
    material: task.material ?? "—",
    category: task.category,
    surface: task.surface,
    sceneStyle: task.sceneStyle,
    assets: task.assets.map(({ role, name }) => ({ role, name })),
  });

  /** 落定后让服务端重算状态与动作：界面不自己把「草稿」改成「待校验」（PRD MUST 5）。 */
  const settled = useCallback(() => router.refresh(), [router]);

  return (
    <div className="space-y-6" data-testid="task-created">
      <StepBar current={2} />

      <Panel
        title="任务摘要"
        actions={<Pill tone={statusPillTone(task.status)}>{task.statusLabel}</Pill>}
      >
        <div className="space-y-3">
          <p className="text-label font-semibold text-ink">{task.title}</p>
          <dl className="space-y-2">
            {rows.map((row) => (
              <div key={row.label} className="flex items-start justify-between gap-3">
                <dt className="text-caption text-ink-tertiary">{row.label}</dt>
                <dd className="text-right text-label text-ink">{row.value}</dd>
              </div>
            ))}
          </dl>
          <Link href="/tasks" className={buttonClass({ variant: "secondary", size: "sm" })}>
            返回任务列表
          </Link>
        </div>
      </Panel>

      <Panel title="执行">
        <RunStep
          taskId={task.id}
          purpose={task.purpose as TaskPurpose}
          hint={`${task.purposeLabel} · ${task.ratio ?? "—"} · ${task.material ?? "—"}`}
          onSettled={settled}
        />
      </Panel>
    </div>
  );
}
