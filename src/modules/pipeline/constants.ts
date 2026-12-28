/**
 * 执行链路的枚举与四段计划（docs/prd/04-pipeline.md「四类用途的四段」「每段做什么」）。
 *
 * 一次执行固定四段：`read` 恒第 1 段、`emit` 恒第 4 段，中间两段按用途取。
 * 段的 `key` 与 `name` 是契约（AC-04-1 要求逐字一致），所以两者都在这里登记，
 * 页面、worker 与用例都从这里取，不在别处写死（AGENTS.md 硬性规则 1）。
 */
import type { AssetKind } from "@/modules/asset/schema";
import type { TaskPurpose } from "@/modules/task/schema";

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

/** 段的名称：与「每段做什么」表的名称列逐字一致（AC-04-1）。 */
export const STAGE_KEY_LABELS: Record<StageKey, string> = {
  read: "读取素材",
  compose: "贴图合成",
  selfcheck: "自检（接缝 · 光影）",
  weave: "抹除印花与杂物",
  fiber: "保留织物肌理",
  tile: "生成四方连续",
  seamcheck: "接缝自检",
  scene: "生成场景",
  enlight: "统一光影",
  emit: "输出成品",
};

/**
 * 每段做什么：既是界面上的一行说明，也是喂给出图上游的提示词骨架。
 * 逐字取自 PRD 的「做什么」列，改文案只改这里。
 */
export const STAGE_KEY_ACTIONS: Record<StageKey, string> = {
  read: "读取本次使用的素材字节，校验文件可解码、尺寸与类型符合用途要求",
  compose: "把图案按场景底图的透视与光照贴上去：图案不变形、不浮在表面、跟随布料垂坠",
  weave: "去水印、去印花、去杂物，转纯白底",
  fiber: "把被抹除区域的织物纹理与褶皱补回来，避免出现一片死白的糊块",
  tile: "把图案做成上下左右都能接上的可平铺图，四边对花",
  scene: "按场景风格生成承载图案的场景图（桌布、床品、窗帘等），图案从图案源图取",
  selfcheck: "落盘前预检接缝连续性与光影统一性，给出数值决定这一版要不要落盘",
  seamcheck: "落盘前计算接缝落差并与阈值比较，不值得落盘就当场失败",
  enlight: "把整图光照统一到同一方向的主光与色温",
  emit: "按输出尺寸落盘成品图，记录 artifact",
};

/**
 * 逐用途的四段 `key` 顺序（PRD 契约表）：`read` 恒第 1 段、`emit` 恒第 4 段。
 * 新增一条用途 = 在这里加一行 + 在 `task` 模块加用途取值。
 */
export const PURPOSE_STAGE_KEYS: Record<TaskPurpose, readonly [StageKey, StageKey, StageKey, StageKey]> = {
  compose: ["read", "compose", "selfcheck", "emit"],
  white: ["read", "weave", "fiber", "emit"],
  seamless: ["read", "tile", "seamcheck", "emit"],
  scene: ["read", "scene", "enlight", "emit"],
};

/**
 * 每种用途拿哪一份素材当出图输入：`read` 段据此检查素材齐不齐，
 * 缺了就当场失败并说清缺什么，而不是拿空白图去跑上游。
 *
 * 完整的输入组合（贴图合成要图案源图 + 场景底图这类）归后续节点的参数化路径，
 * 这里只登记「必须有哪一份」，多出来的素材一并读取备用。
 */
export const PURPOSE_PRIMARY_ASSET_ROLE: Record<TaskPurpose, AssetKind> = {
  compose: "motif",
  white: "white",
  seamless: "motif",
  scene: "motif",
};

/** 一段执行的固定段数：界面上的进度始终是 n/4（PRD MUST 5）。 */
export const STAGE_TOTAL = 4;

/**
 * 每段跑完时写进 `run_stage.log` 的那一行（原型第 3 步的 `STAGE_LOG`）。
 *
 * 一行日志是界面要求的一部分（PRD MUST 5 不得只用颜色表达进度），所以随用途登记；
 * 具体做出来的结果（尺寸、耗时）由阶段处理器追加在后面。
 */
export const PURPOSE_STAGE_LOGS: Record<TaskPurpose, readonly [string, string, string, string]> = {
  compose: [
    "已读取图案源图与场景底图",
    "按桌布透视贴合图案，跟随垂坠褶皱",
    "自检接缝、光影与边缘",
    "输出 8K 成品图",
  ],
  white: [
    "已读取白底底图",
    "抹除原有印花、水印与杂物",
    "保留织物肌理、包边与自然明暗",
    "输出干净白底成品图",
  ],
  seamless: [
    "已读取图案源图",
    "生成四方连续单元并检查跨边界续接",
    "计算接缝落差与肌理均匀度",
    "输出可平铺材质图",
  ],
  scene: [
    "已读取图案源图",
    "按风格生成场景并贴合图案",
    "统一场景光影与摆件位置",
    "输出场景效果图",
  ],
};

/** 一次执行的状态：`pending` 排队，`running` 在跑，`done` / `failed` 是终态。 */
export const RUN_STATUSES = ["pending", "running", "done", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  pending: "等待执行",
  running: "执行中",
  done: "已完成",
  failed: "执行失败",
};

/** 单段的状态（PRD MUST 2）。 */
export const STAGE_STATUSES = ["pending", "running", "done", "failed"] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

/** 段状态的文字说法：界面必须给文字，不能只靠颜色（PRD MUST 5）。 */
export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  pending: "等待",
  running: "进行中",
  done: "完成",
  failed: "失败",
};

/** 一行日志的长度上限：`run_stage.log` 是单行，超长截断并标省略号。 */
export const MAX_STAGE_LOG_LENGTH = 120;

/** worker 的轮询间隔：新执行在请求里只入队，由 worker 认领（AGENTS.md 硬性规则 7）。 */
export const DEFAULT_POLL_INTERVAL_MS = 1000;

/** 单段上游调用上限：超时给明确时长，不无限等待（PRD SHOULD）。 */
export const STAGE_TIMEOUT_MS = 5 * 60 * 1000;

/** 四方连续接缝落差阈值（docs/design/workbench.md §8.4、docs/prd/05-validation.md）。 */
export const SEAM_RATIO_THRESHOLD = 1.3;

/** 执行链路的失败类别（写进 `run.error.code` / `run_stage.error.code`）。 */
export const PIPELINE_ERROR_CODES = {
  /** 上游失败（鉴权、拒绝、超时、格式），适配器已换成中文说法。 */
  upstreamFailed: "UPSTREAM_FAILED",
  /** 服务重启时仍在跑的段：由启动清理改判。 */
  interrupted: "PIPELINE_INTERRUPTED",
  superseded: "PIPELINE_SUPERSEDED",
  /** 处理器抛出的非预期异常。 */
  stageFailed: "STAGE_FAILED",
} as const;
