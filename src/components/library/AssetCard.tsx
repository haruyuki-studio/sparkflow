"use client";

import Image from "next/image";
import type { AssetView } from "@/modules/asset/service";
import { formatAssetMeta } from "./format";

/**
 * 素材卡（docs/design/workbench.md §7.2）：1:1 图 + 左上类型角标 + 名称 + 元信息。
 * 整卡可点，Enter 同效（用的是 `<button>`，不是 div 加 onClick）；
 * 悬停上移 1px 并抬起阴影，告诉用户「这块能点」（SHOULD）。
 */
export interface AssetCardProps {
  asset: AssetView;
  onOpen: (id: string) => void;
}

export function AssetCard({ asset, onOpen }: AssetCardProps) {
  return (
    <button
      type="button"
      onClick={() => onOpen(asset.id)}
      aria-haspopup="dialog"
      className="block overflow-hidden rounded-lg border border-line bg-panel text-left transition hover:-translate-y-px hover:border-line-strong hover:shadow-lift"
    >
      <span className="relative block aspect-square overflow-hidden bg-soft">
        <Image
          src={`${asset.imageUrl}?w=400`}
          alt=""
          width={400}
          height={400}
          unoptimized
          className="h-full w-full object-cover"
        />
        <span className="absolute left-2 top-2 rounded-sm border border-line bg-panel px-1.5 py-0.5 text-tag font-medium text-ink-secondary">
          {asset.kindLabel}
        </span>
      </span>
      <span className="block truncate px-2.5 pt-2 text-label font-medium text-ink">
        {asset.name}
      </span>
      <span className="block truncate px-2.5 pb-2.5 pt-0.5 text-caption text-ink-tertiary">
        {formatAssetMeta(asset)}
      </span>
    </button>
  );
}
