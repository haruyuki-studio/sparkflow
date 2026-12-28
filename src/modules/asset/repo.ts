/**
 * 素材的持久化（docs/prd/00-overview.md 第 7 节 `asset`）。
 */
import { getDb } from "@/lib/db";
import type { CreateAssetInput } from "./schema";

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

export async function listAssetRecords(kind?: string): Promise<AssetRecord[]> {
  return getDb().asset.findMany({
    where: kind ? { kind } : undefined,
    select: ASSET_SELECT,
    orderBy: { createdAt: "desc" },
  });
}

export async function findAssetRecord(id: string): Promise<AssetRecord | null> {
  return getDb().asset.findUnique({ where: { id }, select: ASSET_SELECT });
}

export async function createAssetRecord(input: CreateAssetInput): Promise<AssetRecord> {
  return getDb().asset.create({ data: input, select: ASSET_SELECT });
}

export async function deleteAssetRecord(id: string): Promise<void> {
  await getDb().asset.delete({ where: { id } });
}
