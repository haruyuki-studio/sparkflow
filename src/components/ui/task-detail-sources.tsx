/**
 * 任务详情右栏的素材来源与参数（docs/prd/03-tasks.md MUST 6）。
 *
 * 两栏都只做展示：素材与参数在创建时就固化了。草稿任务要改参数走底部的「继续配置」弹窗
 * （`PATCH /api/tasks/[id]`），任务开始执行后连这条入口也没有（PRD MUST NOT 1）。
 */
import { Panel } from "@/components/ui/Panel";
import { KIND_TAG_CLASS } from "@/components/ui/styles";
import { ASSET_KIND_LABELS } from "@/modules/asset/schema";
import { outputSizeLabelOf } from "@/modules/pipeline/paths";
import { TASK_SCENE_STYLE_PURPOSES, outputSizeTextOf } from "@/modules/task/schema";
import type { TaskView } from "@/modules/task/service";

const EMPTY = "—";

export interface TaskDetailSourcesProps {
  task: TaskView;
}

export function TaskDetailSources({ task }: TaskDetailSourcesProps) {
  // 承载物与场景风格是同一组用途：其余用途的成品里没有「铺在哪」这件事，整行不出现。
  const hasSceneParams = (TASK_SCENE_STYLE_PURPOSES as readonly string[]).includes(task.purpose);

  const params: { label: string; value: string }[] = [
    { label: "比例", value: task.ratio ?? EMPTY },
    { label: "材质质感", value: task.material ?? EMPTY },
    // 档位带长边文案（outputSizeLabelOf），像素直写写成 `宽×高`（F-08）。
    {
      label: "输出尺寸",
      value: task.outputSize ? outputSizeTextOf(outputSizeLabelOf(task.outputSize)) : EMPTY,
    },
    { label: "品类", value: task.category ?? EMPTY },
    ...(hasSceneParams
      ? [
          { label: "承载物", value: task.surface ?? EMPTY },
          { label: "场景风格", value: task.sceneStyle ?? EMPTY },
        ]
      : []),
    {
      label: "统一光影",
      value: task.unifyLight === null ? EMPTY : task.unifyLight ? "开" : "关",
    },
  ];

  return (
    <div className="space-y-4">
      <Panel title="素材来源" testId="source-panel">
        <ul className="space-y-2.5">
          {task.assets.map((asset) => (
            <li key={asset.role} className="flex items-center gap-3">
              <span
                className="h-[72px] w-[96px] shrink-0 rounded-sm border border-line bg-soft"
                style={
                  asset.imageUrl
                    ? {
                        backgroundImage: `url("${asset.imageUrl}?w=400")`,
                        backgroundSize: "cover",
                        backgroundPosition: "center",
                      }
                    : undefined
                }
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className={KIND_TAG_CLASS}>
                  {(ASSET_KIND_LABELS as Record<string, string>)[asset.role] ?? asset.role}
                </span>
                <b className="mt-1 block truncate text-body font-semibold text-ink">
                  {asset.name}
                </b>
              </span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="参数" testId="param-panel">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
          {params.map((param) => (
            <div key={param.label} className="min-w-0">
              <dt className="text-caption text-ink-tertiary">{param.label}</dt>
              <dd className="truncate text-body font-semibold text-ink">{param.value}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  );
}
