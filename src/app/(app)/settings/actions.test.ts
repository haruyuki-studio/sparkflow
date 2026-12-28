import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 演示数据重置的服务端动作（MKACG-1078、docs/prd/07-settings.md SHOULD）。
 *
 * 这里锁三件事：
 * 1. 删除顺序 — 任务必须先删：`TaskAsset` 对素材是 `onDelete: Restrict`，反过来会被外键挡住，
 *    界面上表现为「重置按钮点了没反应」。
 * 2. 没登录就不许删，返回失败结果让界面提示重新登录（不抛错：生产构建会把错误消息换成
 *    英文框架文案）。
 * 3. 中途失败时返回已删的条数，界面能说清「删了一半、再点一次接着删」。
 *
 * 删除本身走各模块的 service，这里只验调用顺序与计数，不连数据库。
 */
const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  listTasks: vi.fn(),
  removeTask: vi.fn(),
  listAssets: vi.fn(),
  removeAsset: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/modules/auth/service", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/modules/task/service", () => ({
  listTasks: mocks.listTasks,
  removeTask: mocks.removeTask,
}));
vi.mock("@/modules/asset/service", () => ({
  listAssets: mocks.listAssets,
  removeAsset: mocks.removeAsset,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

const { resetDemoData } = await import("./actions");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentUser.mockResolvedValue({ id: "user-1", email: "e2e@example.com" });
  mocks.listTasks.mockResolvedValue([{ id: "task-1" }, { id: "task-2" }]);
  mocks.listAssets.mockResolvedValue([{ id: "asset-1" }]);
});

describe("resetDemoData", () => {
  it("先删任务再删素材，并把删掉的条数报回去", async () => {
    const result = await resetDemoData();

    expect(result).toEqual({ ok: true, tasks: 2, assets: 1 });
    expect(mocks.removeTask.mock.calls).toEqual([["task-1"], ["task-2"]]);
    expect(mocks.removeAsset.mock.calls).toEqual([["asset-1"]]);

    const order = [
      ...mocks.removeTask.mock.invocationCallOrder,
      ...mocks.removeAsset.mock.invocationCallOrder,
    ];
    expect(order).toEqual([...order].sort((left, right) => left - right));
    expect(mocks.removeTask.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.removeAsset.mock.invocationCallOrder[0],
    );
  });

  it("重置后把数据散落的页面逐个失效缓存", async () => {
    await resetDemoData();

    expect(mocks.revalidatePath.mock.calls.map(([path]) => path)).toEqual([
      "/settings",
      "/library",
      "/tasks",
      "/copy",
      "/workbench",
    ]);
  });

  it("中途失败时回报已删的条数，并让缓存按现状失效", async () => {
    mocks.removeAsset.mockRejectedValueOnce(new Error("外键挡住"));

    const result = await resetDemoData();

    expect(result).toEqual({
      ok: false,
      message: "重置没做完：已删除 2 个任务、0 个素材，再点一次会接着删剩下的。",
    });
    expect(mocks.revalidatePath.mock.calls.map(([path]) => path)).toEqual([
      "/settings",
      "/library",
      "/tasks",
      "/copy",
      "/workbench",
    ]);
  });

  it("没有登录时一条都不删，返回失败结果", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);

    const result = await resetDemoData();

    expect(result).toEqual({ ok: false, message: "登录状态已失效，请重新登录后再重置" });
    expect(mocks.listTasks).not.toHaveBeenCalled();
    expect(mocks.removeTask).not.toHaveBeenCalled();
    expect(mocks.listAssets).not.toHaveBeenCalled();
    expect(mocks.removeAsset).not.toHaveBeenCalled();
  });
});
