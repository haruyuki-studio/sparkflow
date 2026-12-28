/**
 * 磁盘存储的公共层。`UPLOAD_DIR` 下按业务分两个子目录（docs/architecture.md 第 5 节）：
 * `assets/` 放素材原图、`artifacts/` 放成品图，子目录与文件名由各业务模块生成，
 * 这里负责根目录定位、路径段校验、storage_key 解析，以及读 / 写 / 删除三个原子操作。
 */
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { getEnv } from "./env";
import { AppError } from "./errors";

export function storageRoot(): string {
  return path.resolve(getEnv().UPLOAD_DIR);
}

export async function ensureStorageRoot(): Promise<string> {
  const root = storageRoot();
  await mkdir(root, { recursive: true });
  return root;
}

/** storage_key 里的一段（素材 id、文件名）只允许字母、数字与连字符。 */
const SAFE_SEGMENT = /^[A-Za-z0-9-]+$/;

export function assertStorageSegment(segment: string, message: string): void {
  if (!SAFE_SEGMENT.test(segment)) throw AppError.validationFailed(message);
}

/**
 * 把 storage_key 解析成磁盘绝对路径。`..`、绝对路径等越界写法一律拒绝，
 * 保证读取接口不会读到 `UPLOAD_DIR` 之外的文件。
 */
export function resolveStoragePath(storageKey: string): string {
  const root = storageRoot();
  const resolved = path.resolve(root, storageKey);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw AppError.validationFailed("图片路径不合法");
  }
  return resolved;
}

/** 文件不存在：读文件时要翻译成 404，写失败回滚时直接当成功处理。 */
function isMissingFile(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "ENOENT";
}

/** 写入一个 storage_key，父目录按需创建。 */
export async function writeStorageFile(storageKey: string, bytes: Uint8Array): Promise<void> {
  const target = resolveStoragePath(storageKey);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

/** 读一个 storage_key；文件不在了算 404，不当 500。 */
export async function readStorageFile(storageKey: string): Promise<Buffer> {
  try {
    return await readFile(resolveStoragePath(storageKey));
  } catch (error) {
    if (isMissingFile(error)) {
      throw AppError.notFound("图片文件不存在", { code: "FILE_NOT_FOUND", storageKey });
    }
    throw error;
  }
}

/** 删除一个 storage_key；文件本来就不在时视为已删除，便于失败回滚重复调用。 */
export async function removeStorageFile(storageKey: string): Promise<void> {
  try {
    await unlink(resolveStoragePath(storageKey));
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }
}
