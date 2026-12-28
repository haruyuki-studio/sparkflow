/**
 * 任务的写入参数（docs/prd/00-overview.md 第 7 节 `task`）。
 *
 * 用途四选一，其余参数按用途取用：贴图合成要比例与材质，白底处理要输出尺寸，
 * 四方连续要接缝判定，场景生成要场景风格与统一光影。
 */
import { z } from "zod";

export const TASK_PURPOSES = ["compose", "white", "seamless", "scene"] as const;
export type TaskPurpose = (typeof TASK_PURPOSES)[number];

export const TASK_PURPOSE_LABELS: Record<TaskPurpose, string> = {
  compose: "贴图合成",
  white: "白底处理",
  seamless: "四方连续",
  scene: "生成场景",
};

/** 任务状态只由执行结果派生，不由界面直接改（docs/prd/00-overview.md 第 7 节）。 */
export const TASK_STATUSES = ["draft", "running", "review", "done", "failed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, "请填写任务名称").max(120, "任务名称过长"),
  purpose: z.enum(TASK_PURPOSES),
  ratio: z.string().trim().max(16).optional(),
  material: z.string().trim().max(64).optional(),
  outputSize: z.string().trim().max(32).optional(),
  sceneStyle: z.string().trim().max(64).optional(),
  unifyLight: z.boolean().optional(),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
