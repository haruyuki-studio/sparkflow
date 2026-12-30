import { describe, expect, it } from "vitest";
import type { TaskPurpose } from "@/modules/task/schema";
import {
  buildManualApproveBody,
  buildReworkBody,
  buildReviewPrompt,
  buildSelfCheckPrompt,
  checkItemsOf,
  extractJson,
  isPresetDirection,
  judgeFailureTextOf,
  judgedItemsOf,
  normalizeDirection,
  parseReviews,
  parseSelfCheck,
  reworkMessageOf,
  severityLabelOf,
  sortReviewsForDisplay,
  summarizeChecks,
  type CheckOutcome,
} from "./checks";
import {
  CHECK_ITEM_COUNT,
  CHECK_REASON_FALLBACK,
  REWORK_PASSED_MESSAGE,
  type CheckItemDefinition,
} from "./constants";

/**
 * 五项自检与评审的纯逻辑（MKACG-1074 / AC-2，docs/prd/05-validation.md §8.1）。
 *
 * 项名与顺序必须与 PRD 的四组表格逐字一致；未判定的项不编造结论；评审只留三档严重度。
 */

const PURPOSES: readonly TaskPurpose[] = ["compose", "white", "seamless", "scene"];

/** docs/prd/05-validation.md §8.1 的四组五项，逐字抄下来当断言用。 */
const EXPECTED_NAMES: Record<TaskPurpose, readonly string[]> = {
  compose: ["透视贴合", "光影统一", "布料垂坠", "边缘干净", "图案比例"],
  white: ["印花清除", "杂物水印", "织物肌理保留", "包边完整", "白底纯净"],
  seamless: ["接缝连续", "肌理均匀", "无突兀碎块", "图案比例", "四方连续达标"],
  scene: ["透视贴合", "光影统一", "垂坠自然", "边缘干净", "风格统一"],
};

function outcomeOf(item: CheckItemDefinition, passed: boolean, reason: string | null = null): CheckOutcome {
  return { key: item.key, name: item.name, label: item.label, passed, reason };
}

describe("checkItemsOf", () => {
  it("AC-2 四条用途各有五项，项名与顺序与 PRD §8.1 一致", () => {
    for (const purpose of PURPOSES) {
      const items = checkItemsOf(purpose);
      expect(items.map((item) => item.name)).toEqual(EXPECTED_NAMES[purpose]);
      expect(items).toHaveLength(CHECK_ITEM_COUNT);
    }
  });

  it("AC-2 每项都有「什么样算通过」的说明，且同一用途内不重复", () => {
    for (const purpose of PURPOSES) {
      const labels = checkItemsOf(purpose).map((item) => item.label);
      expect(labels.every((label) => label.trim().length > 0)).toBe(true);
      expect(new Set(labels).size).toBe(CHECK_ITEM_COUNT);
    }
  });

  it("AC-2 同一用途内 key 唯一，跨用途可复用", () => {
    for (const purpose of PURPOSES) {
      const keys = checkItemsOf(purpose).map((item) => item.key);
      expect(new Set(keys).size).toBe(CHECK_ITEM_COUNT);
    }
  });

  it("只有四方连续把两项交给接缝落差判定", () => {
    for (const purpose of PURPOSES) {
      const delegated = judgedItemsOf(purpose).length;
      const seamItems = checkItemsOf(purpose).filter((item) => item.fromSeam);
      if (purpose === "seamless") {
        expect(seamItems.map((item) => item.name)).toEqual(["接缝连续", "四方连续达标"]);
        expect(delegated).toBe(3);
      } else {
        expect(seamItems).toHaveLength(0);
        expect(delegated).toBe(CHECK_ITEM_COUNT);
      }
    }
  });
});

describe("buildSelfCheckPrompt", () => {
  it("把要判的项、每项的通过标准与回复形状都写进去", () => {
    const items = judgedItemsOf("seamless");
    const prompt = buildSelfCheckPrompt(items);

    for (const item of items) {
      expect(prompt).toContain(item.name);
      expect(prompt).toContain(`key=${item.key}`);
      expect(prompt).toContain(item.label);
    }
    expect(prompt).toContain('"checks"');
    // 交给接缝判定的项不该出现在提示词里，避免同一项两个结论。
    expect(prompt).not.toContain("接缝连续");
  });
});

describe("buildReviewPrompt", () => {
  it("Agent 的提示词在前，可解析要求在后", () => {
    const prompt = buildReviewPrompt("你在拾光工作台里负责看图给意见。");

    expect(prompt.startsWith("你在拾光工作台里负责看图给意见。")).toBe(true);
    expect(prompt).toContain('"reviews"');
    expect(prompt).toContain("high|suggest|pass");
  });
});

describe("parseSelfCheck", () => {
  const items = checkItemsOf("compose");

  it("AC-2 逐项判定：通过的项不带原因，未通过的项留下具体原因", () => {
    const reply = JSON.stringify({
      checks: [
        { key: "perspective", passed: true, reason: "" },
        { key: "lighting", passed: false, reason: "右上方抱枕比左下角亮一档" },
        { key: "drape", passed: true },
        { key: "edge", passed: false, reason: "左缘布边有明显白斑" },
        { key: "pattern-scale", passed: true, reason: "" },
      ],
    });

    const outcomes = parseSelfCheck(reply, items);

    expect(outcomes.map((outcome) => [outcome.name, outcome.passed, outcome.reason])).toEqual([
      ["透视贴合", true, null],
      ["光影统一", false, "右上方抱枕比左下角亮一档"],
      ["布料垂坠", true, null],
      ["边缘干净", false, "左缘布边有明显白斑"],
      ["图案比例", true, null],
    ]);
  });

  it("少给的项不编造结论，上游多给的 key 一律丢掉", () => {
    const reply = JSON.stringify({
      checks: [
        { key: "perspective", passed: true },
        { key: "不存在的项", passed: false, reason: "随便写的" },
      ],
    });

    const outcomes = parseSelfCheck(reply, items);

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].key).toBe("perspective");
  });

  it("未通过但没写原因时用兜底说明，保证每项都有可读原因", () => {
    const reply = JSON.stringify({ checks: [{ key: "lighting", passed: false, reason: "   " }] });

    expect(parseSelfCheck(reply, items)[0].reason).toBe(CHECK_REASON_FALLBACK);
  });

  it("passed 不是布尔值的条目整条丢掉", () => {
    const reply = JSON.stringify({ checks: [{ key: "lighting", passed: "yes", reason: "看起来偏暗" }] });

    expect(parseSelfCheck(reply, items)).toEqual([]);
  });

  it("回复完全解析不出来时返回空数组（面板据此显示未判定）", () => {
    expect(parseSelfCheck("网关没有回 JSON", items)).toEqual([]);
  });

  it("上游在 JSON 前后加说明文字也能解析", () => {
    const reply = '判定如下：\n```json\n{"checks":[{"key":"edge","passed":true}]}\n```\n以上。';

    expect(parseSelfCheck(reply, items).map((outcome) => outcome.key)).toEqual(["edge"]);
  });
});

describe("parseReviews", () => {
  it("AC-05-7 三档严重度都收下，四选方向存中文原词", () => {
    const reply = JSON.stringify({
      reviews: [
        { severity: "high", direction: "明暗", body: "右侧抱枕高光过曝" },
        { severity: "suggest", direction: "图案大小", body: "花纹可以再小一号" },
        { severity: "pass", direction: "", body: "整体可用" },
      ],
    });

    expect(parseReviews(reply)).toEqual([
      { severity: "high", direction: "明暗", body: "右侧抱枕高光过曝" },
      { severity: "suggest", direction: "图案大小", body: "花纹可以再小一号" },
      { severity: "pass", direction: null, body: "整体可用" },
    ]);
  });

  it("严重度不是三档之一、或者没有正文的意见整条丢掉", () => {
    const reply = JSON.stringify({
      reviews: [
        { severity: "blocker", direction: "明暗", body: "严重不均" },
        { severity: "suggest", direction: "明暗", body: "   " },
      ],
    });

    expect(parseReviews(reply)).toEqual([]);
  });

  it("自定义方向按原文收下，不当成四选之一", () => {
    const reply = JSON.stringify({
      reviews: [{ severity: "suggest", direction: "整体再清爽一点", body: "底色偏灰" }],
    });

    const [draft] = parseReviews(reply);

    expect(draft.direction).toBe("整体再清爽一点");
    expect(isPresetDirection(draft.direction)).toBe(false);
  });
});

describe("normalizeDirection", () => {
  it("去掉首尾空白，空字符串当作没有方向", () => {
    expect(normalizeDirection("  明暗 ")).toBe("明暗");
    expect(normalizeDirection("   ")).toBeNull();
  });

  it("四选方向才算预设方向", () => {
    expect(isPresetDirection("肌理轻重")).toBe(true);
    expect(isPresetDirection("底色冷暖")).toBe(true);
    expect(isPresetDirection("再亮一点")).toBe(false);
    expect(isPresetDirection(null)).toBe(false);
  });
});

describe("severityLabelOf", () => {
  it("界面按中文说法展示严重度", () => {
    expect(severityLabelOf("high")).toBe("高");
    expect(severityLabelOf("suggest")).toBe("建议");
    expect(severityLabelOf("pass")).toBe("通过");
  });
});

describe("summarizeChecks", () => {
  it("五项全通过才算通过", () => {
    const outcomes = checkItemsOf("compose").map((item) => outcomeOf(item, true));

    expect(summarizeChecks(outcomes, CHECK_ITEM_COUNT)).toEqual({
      passed: 5,
      failed: 0,
      undetermined: 0,
      allPassed: true,
    });
  });

  it("有一项未通过就不算通过，未判定的项单独计数", () => {
    const items = checkItemsOf("compose");
    const outcomes = [outcomeOf(items[0], true), outcomeOf(items[1], false, "右侧偏亮")];

    expect(summarizeChecks(outcomes, CHECK_ITEM_COUNT)).toEqual({
      passed: 1,
      failed: 1,
      undetermined: 3,
      allPassed: false,
    });
  });

  it("一项都没有判定时五项全算未判定，绝不能算通过", () => {
    expect(summarizeChecks([], CHECK_ITEM_COUNT)).toEqual({
      passed: 0,
      failed: 0,
      undetermined: 5,
      allPassed: false,
    });
  });
});

describe("reworkMessageOf", () => {
  const allPassed = { passed: 5, failed: 0, undetermined: 0, allPassed: true };

  it("重做（第 2 次及以后）且五项全通过时给「已按建议重做」文案", () => {
    expect(reworkMessageOf(2, allPassed)).toBe(REWORK_PASSED_MESSAGE);
    expect(reworkMessageOf(3, allPassed)).toBe(REWORK_PASSED_MESSAGE);
  });

  it("首次执行或者没有全通过时不给这句文案", () => {
    expect(reworkMessageOf(1, allPassed)).toBeNull();
    expect(reworkMessageOf(2, { ...allPassed, allPassed: false, failed: 1 })).toBeNull();
  });
});

describe("buildManualApproveBody", () => {
  it("AC-05-3 留痕正文写清当时哪些项没过", () => {
    const items = checkItemsOf("compose");
    const outcomes = [
      outcomeOf(items[0], true),
      outcomeOf(items[1], false, "右上方抱枕过亮"),
      outcomeOf(items[2], true),
    ];

    const body = buildManualApproveBody(outcomes, CHECK_ITEM_COUNT, "客户赶时间，先交付");

    expect(body.split("\n")).toEqual([
      "用户仍然通过",
      "未通过项：光影统一（右上方抱枕过亮）",
      "未判定项：2 项",
      "补充说明：客户赶时间，先交付",
    ]);
  });

  it("五项全通过时正文只有开头一行", () => {
    const outcomes = checkItemsOf("compose").map((item) => outcomeOf(item, true));

    expect(buildManualApproveBody(outcomes, CHECK_ITEM_COUNT)).toBe("用户仍然通过");
  });
});

describe("buildReworkBody", () => {
  it("AC-3 按建议重做的留痕写清方向与补充说明", () => {
    expect(buildReworkBody(["明暗", "肌理轻重"], "右侧更明显")).toBe(
      ["按建议重做", "调整方向：明暗、肌理轻重", "其它调整意见：右侧更明显"].join("\n"),
    );
  });

  it("只给补充说明也成立", () => {
    expect(buildReworkBody([], "按第 1 条改")).toBe(["按建议重做", "其它调整意见：按第 1 条改"].join("\n"));
  });
});

describe("sortReviewsForDisplay", () => {
  it("高严重度排最前，同档按时间", () => {
    const reviews = [
      { severity: "suggest", createdAt: "2024-05-01T00:00:02.000Z" },
      { severity: "high", createdAt: "2024-05-01T00:00:03.000Z" },
      { severity: "high", createdAt: "2024-05-01T00:00:01.000Z" },
    ];

    expect(sortReviewsForDisplay(reviews).map((review) => review.createdAt)).toEqual([
      "2024-05-01T00:00:01.000Z",
      "2024-05-01T00:00:03.000Z",
      "2024-05-01T00:00:02.000Z",
    ]);
  });
});

describe("extractJson", () => {
  it("优先取代码围栏里的对象", () => {
    expect(extractJson('说明\n```json\n{"a":1}\n```\n{"b":2}')).toEqual({ a: 1 });
  });

  it("没有围栏时取第一个 { 到最后一个 }", () => {
    expect(extractJson('前半句 {"a":{"b":2}} 后半句')).toEqual({ a: { b: 2 } });
  });

  it("没有对象或者解析失败时返回 null", () => {
    expect(extractJson("没有 JSON")).toBeNull();
    expect(extractJson("{坏掉的")).toBeNull();
    expect(extractJson("[1,2,3]")).toBeNull();
  });
});

describe("AC-2 判定失败原因的可读文案", () => {
  it("从 { code, message, at } 里取原因并拼上「自检判定失败：」", () => {
    expect(
      judgeFailureTextOf({
        code: "JUDGE_FAILED",
        message: "调用图片理解网关失败：请求超时（120 秒内没有响应）",
        at: "2026-12-30T00:00:00.000Z",
      }),
    ).toBe("自检判定失败：调用图片理解网关失败：请求超时（120 秒内没有响应）");
  });

  it("没有失败记录或原因为空时返回 null", () => {
    expect(judgeFailureTextOf(null)).toBeNull();
    expect(judgeFailureTextOf(undefined)).toBeNull();
    expect(judgeFailureTextOf({ code: "JUDGE_FAILED", message: "   " })).toBeNull();
    expect(judgeFailureTextOf({ code: "JUDGE_FAILED" })).toBeNull();
  });
});
