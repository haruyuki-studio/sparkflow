/**
 * 执行失败的一句界面文案（向导第 3 步与任务详情共用）。
 *
 * 失败记录的形状由 `src/lib/job-failure.ts` 的 `FailureRecord` 决定（`{ code, message }`）；
 * 界面只取 `message`，按错误码分流的地方在服务端，界面不重复判码。两处共用一份实现，
 * 免得 `run.error` / `stage.error` 的形状变了一次只改一处，向导与详情对同一次失败给出不同说法。
 */
export function failureMessageOf(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message.length > 0 ? message : null;
}
