"use client";

import Image from "next/image";
import Link from "next/link";
import type { AssetView } from "@/modules/asset/service";
import { Dialog } from "@/components/ui/Dialog";
import { HINT_CLASS, buttonClass } from "@/components/ui/styles";
import { LIBRARY_COPY } from "./copy";
import { formatAssetMeta } from "./format";

/**
 * 素材详情弹窗（docs/prd/02-library.md MUST 2）。
 *
 * 主体是大图 + 类型标签 + 元信息，底部只放「关闭」和按类型给出的主操作。
 * 主操作是带着这张素材进向导的链接，地址形如 `/tasks/new?purpose=<用途>&asset=<素材 id>`；
 * 哪个类型能进哪个用途由 `ASSET_PRIMARY_ACTIONS` 决定，不在这里判断。
 * 焦点落在主操作上由 `Dialog` 的 `data-dialog-primary` 决定，本文件不自己管焦点。
 */
export interface AssetDialogProps {
  asset: AssetView;
  onClose: () => void;
}

export function AssetDialog({ asset, onClose }: AssetDialogProps) {
  return (
    <Dialog title={asset.name} width="lg" onClose={onClose}>
      <div className="overflow-hidden rounded-lg border border-line bg-soft">
        <Image
          src={`${asset.imageUrl}?w=1024`}
          alt={asset.name}
          width={1024}
          height={1024}
          unoptimized
          className="h-auto w-full object-contain"
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="rounded-sm border border-line px-1.5 py-0.5 text-tag font-medium text-ink-secondary">
          {asset.kindLabel}
        </span>
        <span className={HINT_CLASS}>{formatAssetMeta(asset)}</span>
        <span className={HINT_CLASS}>{asset.fileName}</span>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className={buttonClass({ variant: "ghost" })} onClick={onClose}>
          {LIBRARY_COPY.detailClose}
        </button>
        {asset.primaryActions.map((action, index) => (
          <Link
            key={action.purpose}
            data-dialog-primary={index === 0 ? true : undefined}
            href={`/tasks/new?purpose=${action.purpose}&asset=${asset.id}`}
            className={buttonClass({ variant: index === 0 ? "primary" : "secondary" })}
          >
            {action.label}
          </Link>
        ))}
      </div>
    </Dialog>
  );
}
