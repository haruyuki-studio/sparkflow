"use server";

/**
 * 设置页「演示数据」的重置（docs/prd/07-settings.md「页面结构」第 7 项与 SHOULD）。
 *
 * 只经由各模块的 service 删数据，不写 SQL：
 * - 先删任务：任务下挂的运行、成品图记录、自检结果、评审、配套文案记录随任务级联删除；
 * - 再删素材：`TaskAsset` 对素材是 `onDelete: Restrict`，任务没删干净就删不动素材。
 *
 * 不抛错，一律返回结果对象：生产构建里服务端动作抛出的错误，消息会被框架换成一段英文文案
 * （`react-server-dom-webpack` 会吞掉原始 message），界面就没法告诉用户到底怎么了。
 *
 * 逐条删除、没有事务：中途失败会留下删了一半的状态，返回值里写清已删多少，
 * 再点一次会接着往下删。自用规模下（几十条）不值得为它引入跨模块事务。
 *
 * 成品图的**磁盘文件**没有删除入口（`src/modules/pipeline/artifact.ts` 只写不删），
 * 所以这次重置清到记录层，磁盘上的 `artifacts/**` 仍会留着。
 */
import { revalidatePath } from "next/cache";

import { listAssets, removeAsset } from "@/modules/asset/service";
import { getCurrentUser } from "@/modules/auth/service";
import { listTasks, removeTask } from "@/modules/task/service";

/** 素材、任务、成品图与文案散落在多个页面，重置后逐页失效缓存。 */
const RESET_PAGES = ["/settings", "/library", "/tasks", "/copy", "/workbench"];

function revalidateAll(): void {
  for (const page of RESET_PAGES) {
    revalidatePath(page);
  }
}

/**
 * 重置演示数据。
 *
 * 返回类型直接写在签名上，不导出接口：这个文件是 `"use server"`，只导出异步函数。
 */
export async function resetDemoData(): Promise<
  { ok: true; tasks: number; assets: number } | { ok: false; message: string }
> {
  const user = await getCurrentUser();
  if (!user) {
    // 设置页本身要求登录；走到这里说明会话在提交途中断了，让界面提示重新登录。
    return { ok: false, message: "登录状态已失效，请重新登录后再重置" };
  }

  let tasks = 0;
  let assets = 0;
  try {
    for (const task of await listTasks()) {
      await removeTask(task.id);
      tasks += 1;
    }
    for (const asset of await listAssets()) {
      await removeAsset(asset.id);
      assets += 1;
    }
  } catch {
    // 已经删掉的是事实，缓存要按现状失效；剩下的再点一次会继续删。
    revalidateAll();
    return {
      ok: false,
      message: `重置没做完：已删除 ${tasks} 个任务、${assets} 个素材，再点一次会接着删剩下的。`,
    };
  }

  revalidateAll();
  return { ok: true, tasks, assets };
}
