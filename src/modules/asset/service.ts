/**
 * 素材库的业务层：列表筛选、上传（落盘 + 入库）、改名改类型、删除、读图字节。
 *
 * 上传的顺序是「先校验 → 再落盘 → 最后入库」：磁盘写失败时数据库里不会有行，
 * 入库失败时把刚写下的字节删掉，两头不会出现只有一半的状态（docs/prd/02-library.md MUST 3）。
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { AppError } from "@/lib/errors";
import { readStorageFile, removeStorageFile, writeStorageFile } from "@/lib/storage";
import {
  ASSET_KIND_LABELS,
  ASSET_PRIMARY_ACTIONS,
  type AssetKind,
  type AssetPrimaryAction,
  type UpdateAssetInput,
} from "./schema";
import {
  createAssetRecord,
  deleteAssetRecord,
  findAssetRecord,
  listAssetRecords,
  updateAssetRecord,
  type AssetRecord,
} from "./repo";
import {
  EMPTY_ASSET_FILTER,
  assetStorageKey,
  assertAssetUploadSize,
  assertAssetUploadType,
  detectImageMimeType,
  sanitizeUploadedFileName,
  type AssetFilter,
} from "./upload";

export interface AssetView {
  id: string;
  name: string;
  kind: AssetKind;
  kindLabel: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  /** 读原图的地址；缩略图在地址后加 `?w=<像素>`。 */
  imageUrl: string;
  /** 这张素材能发起的用途，取自 `ASSET_PRIMARY_ACTIONS`。 */
  primaryActions: readonly AssetPrimaryAction[];
}

export function assetImageUrl(id: string): string {
  return `/api/files/assets/${id}`;
}

function toAssetView(record: AssetRecord): AssetView {
  const kind = record.kind as AssetKind;
  return {
    id: record.id,
    name: record.name,
    kind,
    kindLabel: ASSET_KIND_LABELS[kind] ?? record.kind,
    fileName: record.fileName,
    mimeType: record.mimeType,
    size: record.size,
    createdAt: record.createdAt.toISOString(),
    imageUrl: assetImageUrl(record.id),
    primaryActions: ASSET_PRIMARY_ACTIONS[kind] ?? [],
  };
}

/** 列表：类型筛选与关键词可叠加（MUST 6），都为空时给全部。 */
export async function listAssets(filter: AssetFilter = EMPTY_ASSET_FILTER): Promise<AssetView[]> {
  const records = await listAssetRecords(filter);
  return records.map(toAssetView);
}

export async function getAsset(id: string): Promise<AssetView> {
  const record = await findAssetRecord(id);
  if (!record) throw AppError.notFound("素材不存在", { code: "ASSET_NOT_FOUND", id });
  return toAssetView(record);
}

export interface CreateAssetFromUploadInput {
  /** 界面上填的素材名。 */
  name: string;
  kind: AssetKind;
  /** 浏览器给的原始文件名，只用于元信息展示。 */
  originalFileName: string;
  bytes: Uint8Array;
}

/**
 * 上传一张图：体积与真实类型都按字节判定，落盘用生成的 id 做文件名，
 * 浏览器给的文件名与 `type` 都不参与磁盘路径。
 */
export async function createAssetFromUpload(input: CreateAssetFromUploadInput): Promise<AssetView> {
  assertAssetUploadSize(input.bytes.byteLength);
  const mimeType = detectImageMimeType(input.bytes);
  assertAssetUploadType(mimeType);

  const id = randomUUID();
  const storageKey = assetStorageKey(id, mimeType);
  const fileName = sanitizeUploadedFileName(input.originalFileName);

  try {
    await writeStorageFile(storageKey, input.bytes);
  } catch (error) {
    throw new AppError("INTERNAL", "素材图片没能存进服务器磁盘", { cause: error });
  }

  try {
    const record = await createAssetRecord({
      id,
      name: input.name,
      kind: input.kind,
      fileName,
      storageKey,
      mimeType,
      size: input.bytes.byteLength,
    });
    return toAssetView(record);
  } catch (error) {
    // 入库失败就把刚写下的字节收回去，别在磁盘上留孤儿文件（MUST NOT）。
    await removeStorageFile(storageKey).catch(() => undefined);
    throw error;
  }
}

export async function updateAsset(id: string, input: UpdateAssetInput): Promise<AssetView> {
  await getAsset(id);
  const record = await updateAssetRecord(id, input);
  return toAssetView(record);
}

/** 删除素材：先删数据库行，再删磁盘字节；字节删失败不影响删除结果。 */
export async function removeAsset(id: string): Promise<void> {
  const record = await findAssetRecord(id);
  if (!record) throw AppError.notFound("素材不存在", { code: "ASSET_NOT_FOUND", id });
  await deleteAssetRecord(id);
  await removeStorageFile(record.storageKey).catch(() => undefined);
}

export interface AssetFile {
  bytes: Buffer;
  mimeType: string;
}

/**
 * 读素材图片字节。给了 `width` 就用 sharp 等比缩到该宽度（不放大），
 * 列表缩略图因此不用每次下载原图。
 */
export async function readAssetFile(id: string, width?: number): Promise<AssetFile> {
  const record = await findAssetRecord(id);
  if (!record) throw AppError.notFound("素材不存在", { code: "ASSET_NOT_FOUND", id });

  const bytes = await readStorageFile(record.storageKey);
  if (!width) return { bytes, mimeType: record.mimeType };

  try {
    const resized = await sharp(bytes).resize({ width, withoutEnlargement: true }).toBuffer();
    return { bytes: resized, mimeType: record.mimeType };
  } catch {
    // 图片本身有问题时退回原图，读接口不该因为缩略失败而整张打不开。
    return { bytes, mimeType: record.mimeType };
  }
}
