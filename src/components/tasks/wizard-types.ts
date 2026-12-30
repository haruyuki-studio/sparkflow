import type {
  TaskAssetRole,
  TaskMaterial,
  TaskOutputSize,
  TaskRatio,
} from "@/modules/task/schema";

/**
 * 向导与它的两步共用的输入形状。
 *
 * 单独成文件是为了让「壳」与「步骤」都只依赖类型，不互相 import：
 * 壳 import 步骤，步骤再回头 import 壳会绕成环。
 */
export interface WizardAsset {
  id: string;
  name: string;
  kind: TaskAssetRole;
  kindLabel: string;
  /**
   * 预览地址，由服务端从素材模块的 `AssetView.imageUrl` 透传过来。
   * 客户端组件不 import 素材模块（它引了 `node:crypto` 与 `sharp`），只在服务端取。
   */
  imageUrl: string;
}

/** 设置页的默认参数（`docs/prd/07-settings.md`「默认参数」）：新建任务时预填。 */
export interface WizardDefaults {
  ratio: TaskRatio;
  material: TaskMaterial;
  outputSize: TaskOutputSize;
}

/** 通用规则开关：打开的项目出现在第一步的规则提示里。 */
export interface WizardRule {
  label: string;
  on: boolean;
}

/**
 * 向导第一步已选的素材：每格是一串素材 id。
 *
 * 单槽位用途（白底处理 / 四方连续 / 生成场景）可以勾多张，一次提交建 N 个任务（F-04）；
 * 贴图合成有两格，每格只放一张。
 */
export type WizardSlots = Partial<Record<TaskAssetRole, string[]>>;
