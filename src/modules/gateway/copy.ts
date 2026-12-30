/**
 * 文案通道（docs/prd/08-copy.md「四块文案的规则」、docs/prd/02-model-gateway.md `magpie-rest` /
 * `openai-chat`）：走 `gateway(role = 'copy')` 的对话接口，产出四块结构。
 *
 * 本文件只做两件事，写作提示词与落库归 `src/modules/copy`：
 * 1. 调一次 chat 拿回模型原文（`MagpieChatClient`）；
 * 2. 把原文解析成四块并校验规则（`parseCopyDraft` / `checkCopyDraft`）。
 *
 * 上游原文只进日志：错误消息是中文，不写密钥、不回显英文正文（docs/prd/02 MUST 7）。
 */
import { logger } from "@/lib/logger";
import { StageError } from "@/lib/job-failure";
import { QUOTA_EXCEEDED_MESSAGE, UPSTREAM_ERROR_CODES, classifyUpstreamFailure } from "./errors";
import { describeFetchFailure, requestSignal } from "./adapters/http";

/** 对话补全的路径：拼在网关 `baseUrl`（填到 `/v1`）后面。 */
export const CHAT_COMPLETIONS_PATH = "/chat/completions";

/** 文案一次生成要比出图快得多，仍留 2 分钟给上游排队。 */
export const DEFAULT_COPY_TIMEOUT_MS = 120_000;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** 文案通道的最小契约：给一组消息，拿回一段文字。 */
export interface CopyClient {
  complete(messages: ChatMessage[], options?: { signal?: AbortSignal }): Promise<string>;
}

export interface CopyClientOptions {
  /** 网关 Base URL（已去掉尾部 `/`，填到 `/v1`）。 */
  baseUrl: string;
  /** 解密后的网关密钥，只用于请求头，不写日志、不进错误消息。 */
  apiKey: string;
  /** 角色上配的模型名；必填，对话接口没有模型就发不出去。 */
  modelId: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface ChatCompletionPayload {
  choices?: { message?: { content?: unknown; reasoning_content?: unknown } }[];
}

/** 取 `choices[0].message.content`；没有内容时返回 null。 */
export function parseChatContent(payload: unknown): string | null {
  const choices = (payload as ChatCompletionPayload | null)?.choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const content = choices[0]?.message?.content;
  return typeof content === "string" ? content : null;
}

/** 回包只有推理过程、正文为空（推理模型把预算吃在 `reasoning_content` 上）。 */
export function parseReasoningOnly(payload: unknown): boolean {
  const choices = (payload as ChatCompletionPayload | null)?.choices;
  if (!Array.isArray(choices) || choices.length === 0) return false;
  const message = choices[0]?.message;
  const content = typeof message?.content === "string" ? message.content.trim() : "";
  const reasoning =
    typeof message?.reasoning_content === "string" ? message.reasoning_content.trim() : "";
  return content.length === 0 && reasoning.length > 0;
}

export class MagpieChatClient implements CopyClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly modelId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: CopyClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.modelId = options.modelId;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_COPY_TIMEOUT_MS;
  }

  async complete(
    messages: ChatMessage[],
    options: { signal?: AbortSignal } = {},
  ): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${CHAT_COMPLETIONS_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ model: this.modelId, messages }),
        signal: requestSignal(this.timeoutMs, options.signal),
      });
    } catch (error) {
      throw new StageError(
        UPSTREAM_ERROR_CODES.timeout,
        `调用文案网关失败：${describeFetchFailure(error, this.timeoutMs)}`,
        { cause: error },
      );
    }

    const bodyText = await response.text().catch(() => "");

    if (!response.ok) {
      // 上游原文只进日志（MUST 7）：界面拿到的是中文说明，不是 JSON 或英文正文。
      logger.warn("文案网关拒绝了请求", { status: response.status, body: bodyText.slice(0, 500) });
      const failure = classifyUpstreamFailure(response.status, bodyText);
      const message =
        failure.kind === "quota"
          ? `文案网关${QUOTA_EXCEEDED_MESSAGE}`
          : failure.kind === "auth"
            ? `文案网关鉴权失败（HTTP ${response.status}），请到设置页检查该网关的 API Key`
            : failure.kind === "timeout"
              ? "文案网关暂时不可用，请稍后重试"
              : `文案网关拒绝了这次请求（HTTP ${response.status}），请核对网关里配置的模型名称`;
      throw new StageError(failure.code, message);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(bodyText);
    } catch {
      throw new StageError(UPSTREAM_ERROR_CODES.format, "文案网关没有返回合法的 JSON 回包");
    }

    const content = parseChatContent(payload);
    if (content && content.trim().length > 0) return content.trim();

    if (parseReasoningOnly(payload)) {
      throw new StageError(
        UPSTREAM_ERROR_CODES.format,
        "文案网关只回了推理过程、没有给正文，请换一个非推理模型",
      );
    }
    throw new StageError(UPSTREAM_ERROR_CODES.format, "文案网关的回包里没有文字内容");
  }
}

/** 风险提示的三节：主图、详情图、锁定 SKU 规格图，各写一句（docs/prd/06）。 */
export const COPY_RISK_KEYS = ["main", "detail", "sku"] as const;

export type CopyRiskKey = (typeof COPY_RISK_KEYS)[number];

/**
 * 三节的标题与写法：提示词、校验说明与界面小标题都读这一份，
 * 改一处三处一起变（AGENTS.md 规则 1）。
 */
export const COPY_RISK_SECTIONS: Record<CopyRiskKey, { label: string; guidance: string }> = {
  main: { label: "主图风险", guidance: "写清同一张主图只出现一个规格、SKU 不混淆" },
  detail: { label: "详情图风险", guidance: "写清尺寸、颜色、材质与实物存在合理误差" },
  sku: { label: "锁定 SKU 规格图风险", guidance: "写清规格图一经锁定、不随活动变化" },
};

/** 四块文案：与 `copy_doc` 的内容字段同名，`src/modules/copy` 可直接落库。 */
export interface CopyDraft {
  /** 两个备选，一个四字一个五字。 */
  productNames: string[];
  materialName: string;
  marketingDaily: string;
  marketingPromo: string;
  /** 风险提示三节，各一句；键见 `COPY_RISK_KEYS`。 */
  riskNotes: Record<CopyRiskKey, string>;
}

/** 规则不满足时的编号（一条不满足记一条，页面按编号说清要改哪一块）。 */
export const COPY_RULE_CODES = {
  productNameCount: "COPY_PRODUCT_NAME_COUNT",
  productNameLength: "COPY_PRODUCT_NAME_LENGTH",
  materialNameLength: "COPY_MATERIAL_NAME_LENGTH",
  materialNameBannedChar: "COPY_MATERIAL_NAME_BANNED_CHAR",
  marketingEmpty: "COPY_MARKETING_EMPTY",
  promoUrgency: "COPY_PROMO_URGENCY",
  riskMainEmpty: "COPY_RISK_MAIN_EMPTY",
  riskDetailEmpty: "COPY_RISK_DETAIL_EMPTY",
  riskSkuEmpty: "COPY_RISK_SKU_EMPTY",
} as const;

/** 三节各自为空时的编号，键与 `COPY_RISK_KEYS` 一一对应。 */
export const COPY_RISK_RULE_CODES: Record<CopyRiskKey, string> = {
  main: COPY_RULE_CODES.riskMainEmpty,
  detail: COPY_RULE_CODES.riskDetailEmpty,
  sku: COPY_RULE_CODES.riskSkuEmpty,
};

/** 材质名不许出现的字（docs/prd/08「材质名」）。 */
export const BANNED_MATERIAL_CHARS = ["皮", "革", "膜", "硅"] as const;

/** 活动版必须带上的限时卖点措辞（任一即可，docs/prd/08 AC-06-3）。 */
export const PROMO_URGENCY_WORDS = ["限时", "先到先得", "开抢", "今日", "仅剩", "截单"] as const;

/** 商品名两个备选的字数，恰好一个四字一个五字。 */
export const PRODUCT_NAME_LENGTHS = [4, 5] as const;

export const MATERIAL_NAME_LENGTH = 3;

export interface CopyDraftIssue {
  code: string;
  detail: string;
}

/** 按字符数（CJK 逐字）算长度，不用 `String.length` 的 UTF-16 码元数。 */
export function charLength(value: string): number {
  return Array.from(value.trim()).length;
}

/**
 * 四块是否满足 docs/prd/08 的规则。返回全部不满足项，空数组表示通过 ——
 * 一次把问题说完，避免用户改一处又被拦一处。
 */
export function checkCopyDraft(draft: CopyDraft): CopyDraftIssue[] {
  const issues: CopyDraftIssue[] = [];

  const names = draft.productNames.map((name) => name.trim()).filter((name) => name.length > 0);
  if (names.length !== 2) {
    issues.push({
      code: COPY_RULE_CODES.productNameCount,
      detail: `商品名要有两个备选，实际 ${names.length} 个`,
    });
  } else {
    const lengths = names.map(charLength).sort((a, b) => a - b);
    if (lengths[0] !== PRODUCT_NAME_LENGTHS[0] || lengths[1] !== PRODUCT_NAME_LENGTHS[1]) {
      issues.push({
        code: COPY_RULE_CODES.productNameLength,
        detail: `商品名要一个四字、一个五字，实际 ${lengths.join(" 字 / ")} 字`,
      });
    }
  }

  const material = draft.materialName.trim();
  if (charLength(material) !== MATERIAL_NAME_LENGTH) {
    issues.push({
      code: COPY_RULE_CODES.materialNameLength,
      detail: `材质名要三个字，实际 ${charLength(material)} 字`,
    });
  }
  const banned = BANNED_MATERIAL_CHARS.filter((char) => material.includes(char));
  if (banned.length > 0) {
    issues.push({
      code: COPY_RULE_CODES.materialNameBannedChar,
      detail: `材质名里不能有「${banned.join(" ")}」`,
    });
  }

  if (draft.marketingDaily.trim().length === 0 || draft.marketingPromo.trim().length === 0) {
    issues.push({
      code: COPY_RULE_CODES.marketingEmpty,
      detail: "营销文案要日常版与活动版两份",
    });
  } else if (!PROMO_URGENCY_WORDS.some((word) => draft.marketingPromo.includes(word))) {
    issues.push({
      code: COPY_RULE_CODES.promoUrgency,
      detail: `活动版要带限时卖点（${PROMO_URGENCY_WORDS.join(" / ")} 任一处）`,
    });
  }

  for (const key of COPY_RISK_KEYS) {
    if (draft.riskNotes[key].trim().length > 0) continue;
    const section = COPY_RISK_SECTIONS[key];
    issues.push({
      code: COPY_RISK_RULE_CODES[key],
      detail: `${section.label}要写一句：${section.guidance}`,
    });
  }

  return issues;
}

/** 模型回的 JSON 可能是 camelCase 也可能是 snake_case，两个都认。 */
const COPY_DRAFT_FIELDS = {
  productNames: ["productNames", "product_names"],
  materialName: ["materialName", "material_name"],
  marketingDaily: ["marketingDaily", "marketing_daily"],
  marketingPromo: ["marketingPromo", "marketing_promo"],
  riskNotes: ["riskNotes", "risk_notes"],
} as const;

function pickField(source: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (key in source) return source[key];
  }
  return undefined;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * 风险提示三节：只认 `main` / `detail` / `sku` 三个键，缺的留空串，
 * 由 `parseCopyDraft` 统一报成「缺少 riskNotes.sku」这种点名。
 */
function parseRiskNotes(value: unknown): Record<CopyRiskKey, string> {
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const notes = {} as Record<CopyRiskKey, string>;
  for (const key of COPY_RISK_KEYS) notes[key] = asText(source[key]);
  return notes;
}

/** 剥掉 ```json 围栏：模型经常把 JSON 包在代码块里。 */
export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z]*\n([\s\S]*?)\n?```$/.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

/**
 * 把模型原文解析成四块。结构不对就抛 `UPSTREAM_FORMAT`：
 * 拿不到四块时宁可失败，也不交给上层一个半份文案（docs/prd/08 MUST 6）。
 */
export function parseCopyDraft(text: string): CopyDraft {
  const body = stripCodeFence(text);
  if (body.length === 0) {
    throw new StageError(UPSTREAM_ERROR_CODES.format, "文案网关返回了空内容");
  }

  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new StageError(
      UPSTREAM_ERROR_CODES.format,
      "文案网关的输出里没有 JSON 对象，无法取出商品名、材质名与文案",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch {
    throw new StageError(UPSTREAM_ERROR_CODES.format, "文案网关的输出不是合法 JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new StageError(UPSTREAM_ERROR_CODES.format, "文案网关的输出不是 JSON 对象");
  }

  const source = parsed as Record<string, unknown>;
  const rawNames = pickField(source, COPY_DRAFT_FIELDS.productNames);
  const productNames = Array.isArray(rawNames)
    ? rawNames.map(asText).filter((name) => name.length > 0)
    : asText(rawNames).length > 0
      ? [asText(rawNames)]
      : [];

  const riskNotes = parseRiskNotes(pickField(source, COPY_DRAFT_FIELDS.riskNotes));

  const draft: CopyDraft = {
    productNames,
    materialName: asText(pickField(source, COPY_DRAFT_FIELDS.materialName)),
    marketingDaily: asText(pickField(source, COPY_DRAFT_FIELDS.marketingDaily)),
    marketingPromo: asText(pickField(source, COPY_DRAFT_FIELDS.marketingPromo)),
    riskNotes,
  };

  const missing: string[] = [];
  if (draft.productNames.length === 0) missing.push("productNames");
  if (draft.materialName.length === 0) missing.push("materialName");
  if (draft.marketingDaily.length === 0) missing.push("marketingDaily");
  if (draft.marketingPromo.length === 0) missing.push("marketingPromo");
  for (const key of COPY_RISK_KEYS) {
    if (draft.riskNotes[key].length === 0) missing.push(`riskNotes.${key}`);
  }
  if (missing.length > 0) {
    throw new StageError(
      UPSTREAM_ERROR_CODES.format,
      `文案网关的输出缺少这几块：${missing.join("、")}`,
    );
  }

  return draft;
}
