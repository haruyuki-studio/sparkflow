/**
 * 进程启动钩子：先把环境变量校验跑一遍，确保磁盘存储目录存在，再启动进程内执行 worker。
 * 校验失败直接抛错，进程起不来 —— 不带错误配置接流量。
 *
 * 构建阶段不会执行 `register()`（CI 的 `pnpm build` 没有数据库与密钥），因此这里可以直接连库。
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [
    { getEnv },
    { ensureStorageRoot },
    { startPipelineWorker },
    { startCopyWorker },
  ] = await Promise.all([
    import("./lib/env"),
    import("./lib/storage"),
    import("./modules/pipeline/worker"),
    import("./modules/copy/worker"),
  ]);

  getEnv();
  await ensureStorageRoot();

  // 执行链路不阻塞请求：界面入队后由它按用途推进四段。
  startPipelineWorker();
  // 文案生成同样只入队：「生成文案」与任务完成后的自动生成都排在这条循环里。
  startCopyWorker();
}
