// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TaskDetailChecks } from "@/components/ui/task-detail-checks";
import { summarizeChecks } from "@/modules/validation/checks";
import type { ValidationView } from "@/modules/validation/service";

/**
 * 「校验与评审」面板对判定失败的展示（MKACG-1103 AC-2）。
 *
 * 判定没做成时五项都是未判定；只看「未判定」看不出为什么，所以面板必须把
 * 判定失败的原因原文显示出来，没有失败原因时不显示这条提示。
 */

afterEach(cleanup);

function validationOf(judgeFailure: string | null): ValidationView {
  const outcomes = [
    {
      key: "seam-continuity",
      name: "接缝连续",
      label: "四方连续在接缝处连续。",
      passed: false,
      reason: "接缝处断开。",
    },
  ];
  const summary = summarizeChecks(outcomes, 5);

  return {
    taskId: "task-1",
    purpose: "seamless",
    status: "review",
    run: { id: "run-1", attempt: 1, status: "done" },
    checks: [
      {
        key: "seam-continuity",
        name: "接缝连续",
        label: "四方连续在接缝处连续。",
        passed: null,
        reason: null,
      },
      {
        key: "texture-even",
        name: "肌理均匀",
        label: "图案的肌理疏密均匀。",
        passed: null,
        reason: null,
      },
    ],
    seam: null,
    reviews: [],
    summary,
    message: null,
    allPassed: false,
    needsDecision: true,
    judgeFailure,
  };
}

describe("AC-2 校验与评审面板显示判定失败原因", () => {
  it("判定失败时把原因显示出来，五项仍是未判定", () => {
    render(
      <TaskDetailChecks
        validation={validationOf("自检判定失败：调用图片理解网关失败：请求超时（120 秒内没有响应）")}
      />,
    );

    expect(screen.getByTestId("judge-failure").textContent).toContain(
      "自检判定失败：调用图片理解网关失败：请求超时（120 秒内没有响应）",
    );
    expect(screen.getByTestId("check-state-seam-continuity").textContent).toBe("未判定");
  });

  it("没有判定失败原因时不显示失败提示", () => {
    render(<TaskDetailChecks validation={validationOf(null)} />);

    expect(screen.queryByTestId("judge-failure")).toBeNull();
  });
});
