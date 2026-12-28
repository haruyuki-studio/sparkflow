/**
 * 素材的业务操作。
 *
 * 本节点只给最小实现：够任务那边按类型取素材，够页面列出素材库；
 * 上传、去水印、类型校验的规则归后续节点（素材库页与执行链路）。
 */
import { AppError } from "@/lib/errors";
import { ASSET_KIND_LABELS, type AssetKind, type CreateAssetInput } from "./schema";
import {
  createAssetRecord,
  deleteAssetRecord,
  findAssetRecord,
  listAssetRecords,
  type AssetRecord,
} from "./repo";

export interface AssetView extends Omit<AssetRecord, "createdAt"> {
  kindLabel: string;
  createdAt: string;
}

export function toAssetView(record: AssetRecord): AssetView {
  return {
    ...record,
    kindLabel: ASSET_KIND_LABELS[record.kind as AssetKind] ?? record.kind,
    createdAt: record.createdAt.toISOString(),
  };
}

export async function listAssets(kind?: string): Promise<AssetView[]> {
  const records = await listAssetRecords(kind);
  return records.map(toAssetView);
}

export async function getAsset(id: string): Promise<AssetView> {
  const record = await findAssetRecord(id);
  if (!record) {
    throw AppError.notFound("素材不存在", { code: "ASSET_NOT_FOUND", id });
  }
  return toAssetView(record);
}

export async function createAsset(input: CreateAssetInput): Promise<AssetView> {
  return toAssetView(await createAssetRecord(input));
}

export async function removeAsset(id: string): Promise<void> {
  await getAsset(id);
  await deleteAssetRecord(id);
}
