/**
 * 网关模块的常量登记表（docs/prd/00-overview.md 第 7 节 `gateway`、第 4 节「设置」）。
 * 选项集中在模块常量里，页面与路由都从这里取，不在组件里写死（AGENTS.md 硬性规则 1）。
 */

export interface ProtocolDefinition {
  readonly value: string;
  readonly label: string;
  /** 这个形状通常用来干什么（文本 / 图片），只作界面说明，不参与判定。 */
  readonly usage: string;
  /** 端点约定，用于界面提示与文档对照。 */
  readonly endpoint: string;
}

export const GATEWAY_PROTOCOLS = [
  {
    value: "openai-chat",
    label: "OpenAI Chat 兼容",
    usage: "文本",
    endpoint: "POST <baseUrl>/chat/completions",
  },
  {
    value: "anthropic-messages",
    label: "Anthropic Messages 兼容",
    usage: "文本",
    endpoint: "POST <baseUrl>/messages",
  },
  {
    value: "magpie-rest",
    label: "magpie 图片 REST",
    usage: "图片",
    endpoint: "POST <baseUrl>/images/edits",
  },
  {
    value: "magpie-vision",
    label: "magpie 图片理解 MCP",
    usage: "图片理解",
    endpoint: "POST <baseUrl>/mcp/magpie/vision",
  },
] as const satisfies readonly ProtocolDefinition[];

export type GatewayProtocol = (typeof GATEWAY_PROTOCOLS)[number]["value"];

export const GATEWAY_PROTOCOL_VALUES = GATEWAY_PROTOCOLS.map((entry) => entry.value) as [
  GatewayProtocol,
  ...GatewayProtocol[],
];

export function findProtocol(value: string): ProtocolDefinition | undefined {
  return GATEWAY_PROTOCOLS.find((entry) => entry.value === value);
}

export interface GatewayRoleDefinition {
  readonly value: string;
  readonly label: string;
  readonly description: string;
  /** 这个角色固定使用的接口形状：角色决定用途，用途决定协议（第 4 节）。 */
  readonly protocol: GatewayProtocol;
  /** 这个角色的接口要不要指定模型名（docs/prd/07-settings.md「模型网关」必填列）。 */
  readonly needsModel: boolean;
  /**
   * Base URL 的填写样例：拼上协议约定的路径要能直接命中端点。
   * 三个角色填到哪一层不一样（视觉不带 `/v1`，其余要带），样例由角色给出，弹窗不再写死 `https://`。
   */
  readonly baseUrlExample: string;
  /** Base URL 的补充说明：这个角色的地址填到哪一层、为什么（编辑时样例被已有值盖住，靠这句提示）。 */
  readonly baseUrlHint: string;
  /** 模型输入框的提示；`needsModel` 为 false 的角色不显示模型框，这里给 null。 */
  readonly modelHint: string | null;
  /** 密钥字段的叫法：视觉接口用 Token，其余用 API Key。 */
  readonly keyLabel: string;
}

/**
 * 网关角色：一个角色一条网关记录（`gateway.role` 唯一）。
 *
 * 角色取代了旧模型的「模型清单 + 能力标签」：三类用途各自一条网关，
 * 每条只挂一个模型，谁给谁用一目了然，不再维护一张能力对照表。
 */
export const GATEWAY_ROLES = [
  {
    value: "image",
    label: "图片生成",
    description: "出成品图：提示词与参考图交给 magpie 的图片 REST 接口。",
    protocol: "magpie-rest",
    needsModel: true,
    baseUrlExample: "https://magpie.example.com/v1",
    baseUrlHint:
      "地址填到 /v1：出图与模型清单都拼在它后面（<地址>/images/edits、<地址>/models）。",
    modelHint: "magpie 图片模型 ID（如 seedream-4）；留空时上游走默认模型，真实出图会报 404",
    keyLabel: "API Key",
  },
  {
    value: "vision",
    label: "视觉理解",
    description: "读图：把成品图或素材图交给 magpie 视觉接口，取回文字描述。",
    protocol: "magpie-vision",
    needsModel: false,
    baseUrlExample: "https://magpie.example.com",
    baseUrlHint:
      "地址不要带 /v1：视觉端点直接拼在它后面（<地址>/mcp/magpie/vision），带上 /v1 会 404。",
    modelHint: null,
    keyLabel: "Token",
  },
  {
    value: "copy",
    label: "文案",
    description: "写文案：商品名、材质名与营销文案走对话接口。",
    protocol: "openai-chat",
    needsModel: true,
    baseUrlExample: "https://magpie.example.com/v1",
    baseUrlHint: "地址填到 /v1：对话端点拼在它后面（<地址>/chat/completions）。",
    modelHint: "对话模型 ID（如 gpt-4o-mini）",
    keyLabel: "API Key",
  },
] as const satisfies readonly GatewayRoleDefinition[];

export type GatewayRole = (typeof GATEWAY_ROLES)[number]["value"];

export const GATEWAY_ROLE_VALUES = GATEWAY_ROLES.map((entry) => entry.value) as [
  GatewayRole,
  ...GatewayRole[],
];

export type GatewayRoleEntry = (typeof GATEWAY_ROLES)[number];

export function findGatewayRole(value: string): GatewayRoleEntry | undefined {
  return GATEWAY_ROLES.find((entry) => entry.value === value);
}

/**
 * 连接测试的失败类别（MUST 6）：网络错误 / 鉴权失败 / 模型不被网关接受 / 配置错误。
 * 「模型不被接受」单独一类，因为它要改的是模型 ID，而配置错误要改的是 Base URL 或参数。
 */
export const CONNECTION_FAILURE_KINDS = ["network", "auth", "model", "config"] as const;

export type ConnectionFailureKind = (typeof CONNECTION_FAILURE_KINDS)[number];

/** 连接测试的结论：成功记 `ok`，失败直接记类别，界面不必再解析文案。 */
export const CONNECTION_TEST_OUTCOMES = ["ok", ...CONNECTION_FAILURE_KINDS] as const;

export type ConnectionTestOutcome = (typeof CONNECTION_TEST_OUTCOMES)[number];

/** 失败类别在界面上的说法。 */
export const CONNECTION_FAILURE_LABELS: Record<ConnectionFailureKind, string> = {
  network: "网络错误",
  auth: "鉴权失败",
  model: "模型不可用",
  config: "配置错误",
};
