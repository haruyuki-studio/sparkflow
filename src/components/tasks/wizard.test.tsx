// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PURPOSE_STAGE_KEYS, STAGE_KEY_LABELS } from "@/modules/pipeline/constants";
import type { RunDetail, RunStageView } from "@/modules/pipeline/service";
import type { TaskView } from "@/modules/task/service";

import type { WizardAsset } from "./wizard-types";
import { TaskWizard } from "./wizard";

/**
 * 向导第 3 步「执行」的挂载（`docs/design/workbench.md` §7.5 第 3 步）。
 *
 * 这条用例守的是「执行步真的挂在页面上」：RunStep 组件本身有单测，但它一度没有被任何页面挂载，
 * 于是向导第 3 步只剩一句占位文案，任务建完永远停在草稿。断言只做两件事 ——
 * 打开已建任务的向导能看到四段执行计划，并且进入即向 `/runs` 发起执行（POST）。
 */
const fetchJson = vi.hoisted(() => vi.fn());
vi.mock("@/components/api", () => ({ fetchJson }));

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// `next/link` 在 jsdom 里拿不到 App Router 上下文，换成一个普通 a 标签即可。
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

function stage(key: string, name: string): RunStageView {
  return { key, name, status: "pending", log: null, error: null, startedAt: null, finishedAt: null };
}

function startedRun(): RunDetail {
  const stages = PURPOSE_STAGE_KEYS.compose.map((key) => stage(key, STAGE_KEY_LABELS[key]));
  return {
    id: "run-1",
    taskId: "task-1",
    attempt: 1,
    status: "running",
    startedAt: null,
    finishedAt: null,
    error: null,
    judgeError: null,
    stages,
    progress: {
      done: 0,
      total: 4,
      percent: 0,
      currentIndex: 0,
      currentKey: "read",
      currentName: STAGE_KEY_LABELS.read,
      finished: false,
      failedIndex: null,
    },
    artifact: null,
  };
}

function taskView(): TaskView {
  return {
    id: "task-1",
    title: "贴图合成 · 青绿圆点图案源图",
    purpose: "compose",
    purposeLabel: "贴图合成",
    status: "draft",
    statusLabel: "草稿",
    ratio: "4:3",
    material: "TPU",
    outputSize: "8K",
    sceneStyle: null,
    category: "桌布",
    surface: null,
    unifyLight: true,
    createdAt: "2026-12-29T00:00:00.000Z",
    updatedAt: "2026-12-29T00:00:00.000Z",
    assets: [],
  };
}

beforeEach(() => {
  fetchJson.mockReset();
  router.refresh.mockReset();
  // 第一次 GET 读到「还没执行过」，随后 POST 发起执行并返回跑起来的执行记录。
  fetchJson.mockImplementation(async (url: string, init?: { method?: string }) => {
    if (init?.method === "POST") return { run: startedRun() };
    if (url === "/api/tasks/task-1/runs") return { runs: [] };
    throw new Error(`未预期的请求：${url}`);
  });
});

afterEach(() => {
  cleanup();
});

describe("已建任务的向导第 3 步", () => {
  it("挂上执行步：四段计划可见，进入即向 /runs 发起执行", async () => {
    render(
      <TaskWizard
        assets={[]}
        defaults={{ ratio: "4:3", material: "TPU", outputSize: "8K" }}
        rules={[]}
        task={taskView()}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });

    // 四段计划的段名来自模块常量：贴图合成是读素材 → 贴图合成 → 自检 → 输出。
    for (const key of PURPOSE_STAGE_KEYS.compose) {
      expect(screen.getAllByText(STAGE_KEY_LABELS[key]).length).toBeGreaterThan(0);
    }

    const posted = fetchJson.mock.calls.filter(
      ([, init]) => (init as { method?: string } | undefined)?.method === "POST",
    );
    expect(posted.map(([url]) => url)).toEqual(["/api/tasks/task-1/runs"]);
  });

  it("占位文案不再出现：执行步替代了「执行还没开始」那一行", async () => {
    render(
      <TaskWizard
        assets={[]}
        defaults={{ ratio: "4:3", material: "TPU", outputSize: "8K" }}
        rules={[]}
        task={taskView()}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByText("任务已创建，执行还没开始。")).toBeNull();
  });
});

const motifAsset: WizardAsset = {
  id: "asset-motif",
  name: "碎花布",
  kind: "motif",
  kindLabel: "图案源图",
  imageUrl: "/api/assets/asset-motif/file",
};

/** 打开四方连续向导的第 2 步：素材已在第 1 步选好，直接进「确认参数」。 */
function openParamsStep() {
  render(
    <TaskWizard
      assets={[motifAsset]}
      defaults={{ ratio: "4:3", material: "TPU", outputSize: "8K" }}
      rules={[]}
      initialPurpose="seamless"
      initialAssetId="asset-motif"
    />,
  );
  fireEvent.click(screen.getByTestId("wizard-next"));
}

describe("确认参数的自定义输出尺寸（F-08）", () => {
  it("AC-F08-3 选「自定义」填 1024 与 1536，提交的 outputSize 是 1024x1536", async () => {
    fetchJson.mockImplementation(async (url: string, init?: { method?: string }) => {
      if (init?.method === "POST") return { task: { ...taskView(), id: "task-2", outputSize: "1024x1536" } };
      if (url === "/api/tasks/task-2/runs") return { runs: [] };
      throw new Error(`未预期的请求：${url}`);
    });
    openParamsStep();

    fireEvent.click(screen.getByRole("button", { name: "自定义" }));
    fireEvent.change(screen.getByLabelText("宽（像素）"), { target: { value: "1024" } });
    fireEvent.change(screen.getByLabelText("高（像素）"), { target: { value: "1536" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("wizard-submit"));
    });

    const posted = fetchJson.mock.calls.find(
      ([, init]) => (init as { method?: string } | undefined)?.method === "POST",
    );
    expect(posted?.[0]).toBe("/api/tasks");
    expect(JSON.parse((posted?.[1] as { body: string }).body).outputSize).toBe("1024x1536");
  });

  it("AC-F08-4 填 1000 与 1000 时原位提示，不发请求", async () => {
    openParamsStep();

    fireEvent.click(screen.getByRole("button", { name: "自定义" }));
    fireEvent.change(screen.getByLabelText("宽（像素）"), { target: { value: "1000" } });
    fireEvent.change(screen.getByLabelText("高（像素）"), { target: { value: "1000" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("wizard-submit"));
    });

    expect(screen.getByText("尺寸像素要 512–8192 之间、32 的倍数")).toBeTruthy();
    expect(fetchJson).not.toHaveBeenCalled();
  });
});

const sceneAsset: WizardAsset = {
  id: "asset-scene",
  name: "木纹场景",
  kind: "scene",
  kindLabel: "场景底图",
  imageUrl: "/api/assets/asset-scene/file",
};

describe("素材槽位与选择素材弹窗", () => {
  it("AC-1 槽位打开选择弹窗只列同类型素材；确定写回槽位，取消不改槽位", () => {
    render(
      <TaskWizard
        assets={[motifAsset, sceneAsset]}
        defaults={{ ratio: "4:3", material: "TPU", outputSize: "8K" }}
        rules={[]}
      />,
    );
    fireEvent.click(
      within(screen.getByTestId("purpose-options")).getByRole("button", { name: /贴图合成/ }),
    );

    fireEvent.click(screen.getByRole("button", { name: "选择图案源图" }));
    let dialog = screen.getByRole("dialog", { name: "选择图案源图" });
    expect(within(dialog).getByRole("button", { name: "碎花布" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "木纹场景" })).toBeNull();

    const motifOption = within(dialog).getByRole("button", { name: "碎花布" });
    fireEvent.click(motifOption);
    expect(motifOption.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "选择图案源图" })).toBeTruthy();
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "选择图案源图" }));
    dialog = screen.getByRole("dialog", { name: "选择图案源图" });
    fireEvent.click(within(dialog).getByRole("button", { name: "碎花布" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "更换图案源图" })).toBeTruthy();
    expect(screen.getByText("碎花布")).toBeTruthy();
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "选择场景底图" }));
    dialog = screen.getByRole("dialog", { name: "选择场景底图" });
    expect(within(dialog).queryByRole("button", { name: "碎花布" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "木纹场景" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "更换场景底图" })).toBeTruthy();
    expect(screen.getByText("木纹场景")).toBeTruthy();
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("槽位弹窗里就地上传素材", () => {
  const whiteAsset: WizardAsset = {
    id: "asset-white",
    name: "白底底图",
    kind: "white",
    kindLabel: "白底底图",
    imageUrl: "/api/assets/asset-white/file",
  };

  function uploadedView(id: string, name: string, kind: "motif" | "scene" | "white") {
    const labels = { motif: "图案源图", scene: "场景底图", white: "白底底图" } as const;
    return {
      id,
      name,
      kind,
      kindLabel: labels[kind],
      fileName: `${name}.png`,
      mimeType: "image/png",
      size: 128,
      createdAt: "2026-12-30T00:00:00.000Z",
      imageUrl: `/api/assets/${id}/file`,
      primaryActions: [],
    };
  }

  it("上传的类型与槽位不一致时不写进槽位，只进候选并留在弹窗里提示", async () => {
    fetchJson.mockImplementation(async (url: string, init?: { method?: string }) => {
      if (init?.method === "POST" && url === "/api/assets") {
        return { asset: uploadedView("asset-uploaded-scene", "顺手拍的场景", "scene") };
      }
      throw new Error(`未预期的请求：${url}`);
    });
    render(
      <TaskWizard
        assets={[motifAsset]}
        defaults={{ ratio: "4:3", material: "TPU", outputSize: "8K" }}
        rules={[]}
      />,
    );
    fireEvent.click(
      within(screen.getByTestId("purpose-options")).getByRole("button", { name: /贴图合成/ }),
    );

    fireEvent.click(screen.getByRole("button", { name: "选择图案源图" }));
    const picker = screen.getByRole("dialog", { name: "选择图案源图" });
    fireEvent.click(within(picker).getByRole("button", { name: "上传新素材" }));

    const upload = screen.getByRole("dialog", { name: "上传素材" });
    const kind = within(upload).getByLabelText("素材类型") as HTMLSelectElement;
    expect(kind.value).toBe("motif");
    fireEvent.change(within(upload).getByLabelText("图片文件"), {
      target: { files: [new File(["x"], "顺手拍的场景.png", { type: "image/png" })] },
    });
    expect((within(upload).getByLabelText("素材名称") as HTMLInputElement).value).toBe("顺手拍的场景");
    fireEvent.change(kind, { target: { value: "scene" } });
    await act(async () => {
      fireEvent.click(within(upload).getByRole("button", { name: "加入素材库" }));
    });

    // 上传的素材是场景底图，不该塞进「图案源图」槽位：槽位还空着，下一步仍然禁用。
    const back = screen.getByRole("dialog", { name: "选择图案源图" });
    expect(within(back).getByRole("status").textContent).toContain("顺手拍的场景");
    // 弹窗里仍然只有图案源图的素材，刚传的场景底图不会出现在这里。
    expect(within(back).queryByRole("button", { name: "顺手拍的场景" })).toBeNull();
    expect(
      within(back).getByRole("button", { name: "碎花布" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(screen.getByRole("button", { name: "选择图案源图" })).toBeTruthy();
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(back).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "选择图案源图" })).toBeTruthy();

    // 新素材进了候选：场景底图槽位的弹窗里能选到它。
    fireEvent.click(screen.getByRole("button", { name: "选择场景底图" }));
    const sceneDialog = screen.getByRole("dialog", { name: "选择场景底图" });
    fireEvent.click(within(sceneDialog).getByRole("button", { name: "顺手拍的场景" }));
    fireEvent.click(within(sceneDialog).getByRole("button", { name: "确定" }));
    expect(screen.getByText("顺手拍的场景")).toBeTruthy();
  });

  it("上传的类型就是槽位类型时直接选进槽位并关掉弹窗", async () => {
    fetchJson.mockImplementation(async (url: string, init?: { method?: string }) => {
      if (init?.method === "POST" && url === "/api/assets") {
        return { asset: uploadedView("asset-uploaded-white", "刚拍的白底", "white") };
      }
      throw new Error(`未预期的请求：${url}`);
    });
    render(
      <TaskWizard
        assets={[whiteAsset]}
        defaults={{ ratio: "4:3", material: "TPU", outputSize: "8K" }}
        rules={[]}
      />,
    );
    fireEvent.click(
      within(screen.getByTestId("purpose-options")).getByRole("button", { name: /白底处理/ }),
    );

    fireEvent.click(screen.getByRole("button", { name: "选择白底底图" }));
    const picker = screen.getByRole("dialog", { name: "选择白底底图" });
    fireEvent.click(within(picker).getByRole("button", { name: "上传新素材" }));
    const upload = screen.getByRole("dialog", { name: "上传素材" });
    expect((within(upload).getByLabelText("素材类型") as HTMLSelectElement).value).toBe("white");
    fireEvent.change(within(upload).getByLabelText("图片文件"), {
      target: { files: [new File(["x"], "刚拍的白底.png", { type: "image/png" })] },
    });
    await act(async () => {
      fireEvent.click(within(upload).getByRole("button", { name: "加入素材库" }));
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    const slotCard = screen.getByRole("button", { name: "更换白底底图" });
    expect(slotCard).toBeTruthy();
    // 弹窗都关掉后焦点回到槽位卡上，键盘用户不用从页面顶端重新找起。
    expect(document.activeElement).toBe(slotCard);
    expect(screen.getByText("刚拍的白底")).toBeTruthy();
    expect((screen.getByTestId("wizard-next") as HTMLButtonElement).disabled).toBe(false);
  });
});
