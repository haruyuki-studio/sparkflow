"use client";

import { useState } from "react";
import { Panel } from "@/components/ui/Panel";
import { Switch } from "@/components/ui/Switch";
import {
  FIELD_CLASS,
  HINT_CLASS,
  INPUT_CLASS,
  LABEL_CLASS,
  chipClass,
  noticeClass,
} from "@/components/ui/styles";
import { outputEdgeOf, UPSTREAM_MAX_EDGE } from "@/modules/pipeline/paths";
import {
  TASK_BATCH_PURPOSES,
  TASK_CATEGORIES,
  TASK_MATERIALS,
  PIXEL_SIZE_MAX_EDGE,
  PIXEL_SIZE_MIN_EDGE,
  PIXEL_SIZE_STEP,
  TASK_OUTPUT_SIZES,
  TASK_RATIOS,
  TASK_SCENE_STYLES,
  TASK_SCENE_STYLE_PURPOSES,
  TASK_SURFACES,
  type TaskCategory,
  type TaskMaterial,
  type TaskPurpose,
  type TaskRatio,
  type TaskSceneStyle,
  type TaskSurface,
} from "@/modules/task/schema";
import { requiredSlots, slotLabel } from "@/modules/task/slots";
import { buildTaskSummaryRows } from "@/modules/task/summary";

import { thumbnailStyle } from "./task-thumbnail";
import type { WizardAsset, WizardSlots } from "./wizard-types";

/**
 * 输出尺寸的提示：档位名对应的成品长边，超出上游上限的那部分是上采样。
 * 文案由常量拼出来，改了 `OUTPUT_SIZE_EDGES` 或 `UPSTREAM_MAX_EDGE` 这里跟着变。
 */
const OUTPUT_SIZE_HINT = `${TASK_OUTPUT_SIZES.map(
  (size) => `${size} = 长边 ${outputEdgeOf(size)}`,
).join("、")}；超出上游上限 ${UPSTREAM_MAX_EDGE} 的部分为上采样，只补像素、不增加细节；自定义尺寸填 ${PIXEL_SIZE_MIN_EDGE}–${PIXEL_SIZE_MAX_EDGE} 之间、${PIXEL_SIZE_STEP} 的倍数`;

/**
 * 向导第二步：确认参数（`docs/design/workbench.md` §7.5）。
 *
 * 参数一律是可点的 chip，选中的用 `aria-pressed` 标出；品类对四条用途都出现，
 * 承载物与场景风格只对贴图合成与生成场景出现，其余用途传 null（`docs/prd/03-tasks.md` MUST 4）。
 * 右栏摘要与左栏同一份状态，
 * 改哪一项都能立刻在摘要里看到，避免「下一步才发现参数不对」。
 */
export interface WizardParamsStepProps {
  purpose: TaskPurpose;
  assets: readonly WizardAsset[];
  slots: WizardSlots;
  ratio: TaskRatio;
  material: TaskMaterial;
  /** 输出尺寸：档位名或像素直写（`宽x高`），与 `taskOutputSizeSchema` 同一口径。 */
  outputSize: string;
  /** 输出尺寸不合规时原位提示（向导提交前校验，F-08）。 */
  outputSizeError: string | null;
  category: TaskCategory;
  surface: TaskSurface;
  sceneStyle: TaskSceneStyle;
  unifyLight: boolean;
  onRatio: (value: TaskRatio) => void;
  onMaterial: (value: TaskMaterial) => void;
  onOutputSize: (value: string) => void;
  onCategory: (value: TaskCategory) => void;
  onSurface: (value: TaskSurface) => void;
  onSceneStyle: (value: TaskSceneStyle) => void;
  onUnifyLight: (value: boolean) => void;
}

function ParamChips<T extends string>({
  label,
  options,
  value,
  onChange,
  hint,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  /** 选项下面的一行说明，缺省就不显示。 */
  hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <p className={LABEL_CLASS}>{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            onClick={() => onChange(option)}
            className={chipClass(option === value)}
          >
            {option}
          </button>
        ))}
      </div>
      {hint ? <p className={HINT_CLASS}>{hint}</p> : null}
    </div>
  );
}

/** 像素直写输入框里的宽高：还没填全时那一格是空串。 */
interface PixelSizeInput {
  width: string;
  height: string;
}

/** 从已选尺寸里拆出宽高（第 1、2 步来回切换时回填输入框）；档位名拆不出数字，给空串。 */
function splitPixelSize(value: string): PixelSizeInput {
  const matched = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/.exec(value);
  return matched ? { width: matched[1], height: matched[2] } : { width: "", height: "" };
}

/**
 * 输出尺寸：8K / 4K / 2K 三档 + 「自定义」（F-08）。
 *
 * 选「自定义」时露出宽、高两个输入框，按 `宽x高` 拼成像素直写；两格没填全时给空串。
 * 合规与否交给向导提交前按 `taskOutputSizeSchema` 判断，这里只把错误原位显示出来。
 */
function OutputSizeField({
  value,
  customSize,
  error,
  onChange,
  onCustomSize,
}: {
  value: string;
  customSize: PixelSizeInput;
  error: string | null;
  onChange: (value: string) => void;
  onCustomSize: (next: PixelSizeInput) => void;
}) {
  const isCustom = !(TASK_OUTPUT_SIZES as readonly string[]).includes(value);

  function changeEdge(edge: keyof PixelSizeInput, next: string) {
    const updated = { ...customSize, [edge]: next };
    onCustomSize(updated);
    onChange(updated.width && updated.height ? `${updated.width}x${updated.height}` : "");
  }

  return (
    <div className="space-y-1.5">
      <p className={LABEL_CLASS}>输出尺寸</p>
      <div className="flex flex-wrap gap-2">
        {TASK_OUTPUT_SIZES.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === value}
            onClick={() => onChange(option)}
            className={chipClass(option === value)}
          >
            {option}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={isCustom}
          onClick={() => changeEdge("width", customSize.width)}
          className={chipClass(isCustom)}
        >
          自定义
        </button>
      </div>
      {isCustom ? (
        <div className="flex flex-wrap gap-3">
          <label className={FIELD_CLASS}>
            <span className={LABEL_CLASS}>宽（像素）</span>
            <input
              type="number"
              className={INPUT_CLASS}
              step={PIXEL_SIZE_STEP}
              min={PIXEL_SIZE_MIN_EDGE}
              max={PIXEL_SIZE_MAX_EDGE}
              value={customSize.width}
              onChange={(event) => changeEdge("width", event.target.value)}
            />
          </label>
          <label className={FIELD_CLASS}>
            <span className={LABEL_CLASS}>高（像素）</span>
            <input
              type="number"
              className={INPUT_CLASS}
              step={PIXEL_SIZE_STEP}
              min={PIXEL_SIZE_MIN_EDGE}
              max={PIXEL_SIZE_MAX_EDGE}
              value={customSize.height}
              onChange={(event) => changeEdge("height", event.target.value)}
            />
          </label>
        </div>
      ) : null}
      {error ? <p className={noticeClass("danger")}>{error}</p> : null}
      <p className={HINT_CLASS}>{OUTPUT_SIZE_HINT}</p>
    </div>
  );
}

export function WizardParamsStep({
  purpose,
  assets,
  slots,
  ratio,
  material,
  outputSize,
  outputSizeError,
  category,
  surface,
  sceneStyle,
  unifyLight,
  onRatio,
  onMaterial,
  onOutputSize,
  onCategory,
  onSurface,
  onSceneStyle,
  onUnifyLight,
}: WizardParamsStepProps) {
  const hasSceneParams = TASK_SCENE_STYLE_PURPOSES.includes(purpose);
  /** 自定义尺寸的两个输入格：从已选尺寸回填，档位名回填成空串。 */
  const [customSize, setCustomSize] = useState<PixelSizeInput>(() => splitPixelSize(outputSize));
  const picked = requiredSlots(purpose).flatMap((role) =>
    (slots[role] ?? []).flatMap((id) => {
      const asset = assets.find((item) => item.id === id);
      return asset ? [{ role, asset }] : [];
    }),
  );

  /** 勾了多张同类素材：这一批会建 N 个参数相同的任务（F-04）。 */
  const batchCount = TASK_BATCH_PURPOSES.includes(purpose) ? picked.length : 0;

  const rows = buildTaskSummaryRows({
    purpose,
    ratio,
    outputSize,
    material,
    category,
    surface: hasSceneParams ? surface : null,
    sceneStyle: hasSceneParams ? sceneStyle : null,
    assets: picked.map(({ role, asset }) => ({ role, name: asset.name })),
  });

  return (
    <div className="grid gap-4 min-[720px]:grid-cols-[1fr_290px] min-[1180px]:grid-cols-[1fr_320px]">
      <Panel title="参数">
        <div className="space-y-4">
          <ParamChips label="比例" options={TASK_RATIOS} value={ratio} onChange={onRatio} />
          <ParamChips label="材质质感" options={TASK_MATERIALS} value={material} onChange={onMaterial} />
          <OutputSizeField
            value={outputSize}
            customSize={customSize}
            error={outputSizeError}
            onChange={onOutputSize}
            onCustomSize={setCustomSize}
          />
          <ParamChips label="品类" options={TASK_CATEGORIES} value={category} onChange={onCategory} />
          {hasSceneParams ? (
            <>
              <ParamChips label="承载物" options={TASK_SURFACES} value={surface} onChange={onSurface} />
              <ParamChips label="场景风格" options={TASK_SCENE_STYLES} value={sceneStyle} onChange={onSceneStyle} />
            </>
          ) : null}

          <div className="flex items-start justify-between gap-4 border-t border-line pt-4">
            <div className="space-y-0.5">
              <p className="text-body text-ink">多图统一光影</p>
              <p className="text-caption text-ink-tertiary">同批场景图保持同一方向主光与色温。</p>
            </div>
            <Switch checked={unifyLight} label="多图统一光影" onChange={onUnifyLight} />
          </div>
        </div>
      </Panel>

      <Panel title="任务摘要">
        <div className="space-y-3">
          {picked.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {picked.map(({ role, asset }) => (
                <li key={`${role}-${asset.id}`} className="space-y-1">
                  <div
                    aria-hidden="true"
                    className="h-[50px] w-[66px] rounded-xs border border-line bg-soft"
                    style={thumbnailStyle(asset.imageUrl, purpose)}
                  />
                  <p className="w-[66px] truncate text-caption text-ink-tertiary">{slotLabel(role)}</p>
                </li>
              ))}
            </ul>
          ) : null}

          <dl className="space-y-2">
            {rows.map((row) => (
              <div key={row.label} className="flex items-start justify-between gap-3">
                <dt className="text-caption text-ink-tertiary">{row.label}</dt>
                <dd className="text-right text-label text-ink">{row.value}</dd>
              </div>
            ))}
          </dl>

          {batchCount > 1 ? (
            <p className={noticeClass("positive")}>
              这一批会建 {batchCount} 个任务，参数与场景风格都相同。
            </p>
          ) : null}
          <p className={HINT_CLASS}>开始执行后参数会写进任务，之后改动不影响已建的任务。</p>
        </div>
      </Panel>
    </div>
  );
}
