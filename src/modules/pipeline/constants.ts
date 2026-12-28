/**
 * 执行链路的枚举（docs/prd/00-overview.md 第 7 节 `run`、`run_stage`；第 4 节四段结构）。
 *
 * 一次执行固定四段：`read` 恒第 1 段、`emit` 恒第 4 段，中间两段按用途取。
 * 本节点只登记这些常量，跑链路的是后续节点。
 */
export const STAGE_KEYS = [
  "read",
  "compose",
  "selfcheck",
  "weave",
  "fiber",
  "tile",
  "seamcheck",
  "scene",
  "enlight",
  "emit",
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

export const STAGE_KEY_LABELS: Record<StageKey, string> = {
  read: "读图",
  compose: "合成",
  selfcheck: "自检",
  weave: "织理",
  fiber: "肌理",
  tile: "平铺",
  seamcheck: "接缝判定",
  scene: "场景",
  enlight: "光影",
  emit: "出图",
};

export const RUN_STATUSES = ["pending", "running", "done", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** 四方连续接缝落差阈值（docs/prd/05-validation.md）。 */
export const SEAM_RATIO_THRESHOLD = 1.3;
