/**
 * 素材表的读写：只做数据访问，筛选条件与业务规则在 `service.ts`。
 */
import { getDb } from "@/lib/db";
import type { CreateAssetInput, UpdateAssetInput } from "./schema";
import type { AssetFilter } from "./upload";

export interface AssetRecord {
  id: string;
  name: string;
  kind: string;
  fileName: string;
  storageKey: string;
  mimeType: string;
  size: number;
  createdAt: Date;
}

const ASSET_SELECT = {
  id: true,
  name: true,
  kind: true,
  fileName: true,
  storageKey: true,
  mimeType: true,
  size: true,
  createdAt: true,
} as const;

/** 按筛选条件列素材，新的在前（docs/design/workbench.md SHOULD：created_at 倒序）。 */
export async function listAssetRecords(filter: AssetFilter): Promise<AssetRecord[]> {
  return getDb().asset.findMany({
    where: {
      ...(filter.kind ? { kind: filter.kind } : {}),
      ...(filter.q ? { name: { contains: filter.q, mode: "insensitive" } } : {}),
    },
    orderBy: { createdAt: "desc" },
    select: ASSET_SELECT,
  });
}

export async function findAssetRecord(id: string): Promise<AssetRecord | null> {
  return getDb().asset.findFirst({ where: { id }, select: ASSET_SELECT });
}

export async function createAssetRecord(input: CreateAssetInput): Promise<AssetRecord> {
  return getDb().asset.create({ data: input, select: ASSET_SELECT });
}

export async function updateAssetRecord(id: string, input: UpdateAssetInput): Promise<AssetRecord> {
  return getDb().asset.update({ where: { id }, data: input, select: ASSET_SELECT });
}

export async function deleteAssetRecord(id: string): Promise<void> {
  await getDb().asset.delete({ where: { id } });
}
