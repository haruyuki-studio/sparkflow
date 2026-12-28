"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";
import type { AssetView } from "@/modules/asset/service";
import {
  DIALOG_TITLE_CLASS,
  HINT_CLASS,
  OVERLAY_CLASS,
  buttonClass,
  dialogClass,
} from "@/components/ui/styles";
import { LIBRARY_COPY } from "./copy";
import { formatAssetMeta } from "./format";

/**
 * 素材详情弹窗（docs/prd/02-library.md MUST 2）。
 *
 * 主体是大图 + 类型标签 + 元信息，底部只放「关闭」和按类型给出的主操作。
 * 主操作是带着这张素材进向导的链接，地址形如 `/tasks/new?purpose=<用途>&asset=<素材 id>`；
 * 哪个类型能进哪个用途由 `ASSET_PRIMARY_ACTIONS` 决定，不在这里判断。
 */
export interface AssetDialogProps {
  asset: AssetView;
  onClose: () => void;
}

export function AssetDialog({ asset, onClose }: AssetDialogProps) {
  const primaryRef = useRef<HTMLAnchorElement | null>(null);

  // 打开就落在主操作上，敲 Enter 直接开工。
  useEffect(() => {
    primaryRef.current?.focus();
  }, [asset.id]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className={OVERLAY_CLASS} role="presentation" onClick={onClose}>
      <div
        className={dialogClass({ width: "lg" })}
        role="dialog"
        aria-modal="true"
        aria-label={asset.name}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className={DIALOG_TITLE_CLASS}>{asset.name}</h2>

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
              ref={index === 0 ? primaryRef : undefined}
              href={`/tasks/new?purpose=${action.purpose}&asset=${asset.id}`}
              className={buttonClass({ variant: index === 0 ? "primary" : "secondary" })}
            >
              {action.label}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
