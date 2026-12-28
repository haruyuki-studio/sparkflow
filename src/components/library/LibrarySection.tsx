"use client";

import { useEffect, useRef, useState } from "react";
import { fetchJson } from "@/components/api";
import { ErrorState } from "@/components/ui/ErrorState";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { INPUT_CLASS, buttonClass, chipClass } from "@/components/ui/styles";
import { ASSET_KIND_FILTER_ALL, ASSET_KIND_LABELS, ASSET_KINDS } from "@/modules/asset/schema";
import type { AssetKindFilter } from "@/modules/asset/schema";
import type { AssetView } from "@/modules/asset/service";
import { AssetCard } from "./AssetCard";
import { AssetDialog } from "./AssetDialog";
import { UploadDialog } from "./UploadDialog";
import { LIBRARY_COPY } from "./copy";

/** 搜索框输入到发请求之间的等待：避免每敲一个字都打一次接口。 */
const SEARCH_DEBOUNCE_MS = 180;

const KIND_CHIPS: readonly { value: AssetKindFilter; label: string }[] = [
  { value: ASSET_KIND_FILTER_ALL, label: LIBRARY_COPY.allKinds },
  ...ASSET_KINDS.map((kind) => ({ value: kind, label: ASSET_KIND_LABELS[kind] })),
];

/**
 * 素材库主体（docs/prd/02-library.md）：搜索 + 类型筛选 + 上传 + 网格 + 详情弹窗。
 *
 * 首屏数据由服务端页面取好传进来，之后的筛选变化再向 `/api/assets` 要一遍，
 * 保证「筛选」走的是真正的接口参数而不是只过滤一屏。
 */
export interface LibrarySectionProps {
  initialAssets: AssetView[];
}

export function LibrarySection({ initialAssets }: LibrarySectionProps) {
  const toast = useToast();
  const [assets, setAssets] = useState<AssetView[]>(initialAssets);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<AssetKindFilter>(ASSET_KIND_FILTER_ALL);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const skipFirstLoad = useRef(true);

  const filtered = query.trim().length > 0 || kind !== ASSET_KIND_FILTER_ALL;

  useEffect(() => {
    // 首屏已经有服务端给的数据，第一次渲染不必再打一次接口。
    if (skipFirstLoad.current) {
      skipFirstLoad.current = false;
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams();
    if (query.trim().length > 0) params.set("q", query.trim());
    if (kind !== ASSET_KIND_FILTER_ALL) params.set("kind", kind);

    setLoading(true);
    const timer = setTimeout(() => {
      fetchJson<{ assets: AssetView[] }>(`/api/assets?${params.toString()}`, {
        signal: controller.signal,
      })
        .then((data) => {
          setAssets(data.assets);
          setError(null);
        })
        .catch((loadError: unknown) => {
          if (controller.signal.aborted) return;
          setError(loadError instanceof Error ? loadError.message : LIBRARY_COPY.loadFailed);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, kind]);

  /** 刚上传的素材要不要留在当前这一屏：得同时过类型与关键词两道。 */
  function matchesFilter(asset: AssetView): boolean {
    if (kind !== ASSET_KIND_FILTER_ALL && asset.kind !== kind) return false;
    const needle = query.trim().toLowerCase();
    return needle.length === 0 || asset.name.toLowerCase().includes(needle);
  }

  const selected = assets.find((asset) => asset.id === openId) ?? null;
  const countText = filtered ? LIBRARY_COPY.countFiltered(assets.length) : LIBRARY_COPY.count(assets.length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          className={`${INPUT_CLASS} min-[720px]:max-w-xs`}
          value={query}
          aria-label={LIBRARY_COPY.searchLabel}
          placeholder={LIBRARY_COPY.searchPlaceholder}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div role="group" aria-label={LIBRARY_COPY.filterLabel} className="flex flex-wrap items-center gap-2">
          {KIND_CHIPS.map((chip) => (
            <button
              key={chip.value}
              type="button"
              aria-pressed={kind === chip.value}
              className={chipClass(kind === chip.value)}
              onClick={() => setKind(chip.value)}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`${buttonClass({ variant: "secondary", size: "sm" })} ml-auto`}
          onClick={() => setUploading(true)}
        >
          {LIBRARY_COPY.upload}
        </button>
      </div>

      <p className="text-footnote text-ink-tertiary" aria-live="polite">
        {countText}
      </p>

      {error ? <ErrorState message={error} /> : null}

      {assets.length === 0 ? (
        filtered ? (
          <EmptyState message={LIBRARY_COPY.noMatch} hint={LIBRARY_COPY.noMatchHint} />
        ) : (
          <EmptyState
            message={LIBRARY_COPY.emptyMessage}
            hint={LIBRARY_COPY.emptyHint}
            action={
              <button type="button" className={buttonClass({})} onClick={() => setUploading(true)}>
                {LIBRARY_COPY.upload}
              </button>
            }
          />
        )
      ) : (
        <div
          aria-busy={loading}
          className="grid grid-cols-2 gap-3 min-[720px]:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]"
        >
          {assets.map((asset) => (
            <AssetCard key={asset.id} asset={asset} onOpen={setOpenId} />
          ))}
        </div>
      )}

      {selected ? <AssetDialog asset={selected} onClose={() => setOpenId(null)} /> : null}

      {uploading ? (
        <UploadDialog
          onClose={() => setUploading(false)}
          onUploaded={(asset) => {
            setUploading(false);
            setAssets((previous) =>
              matchesFilter(asset) ? [asset, ...previous] : previous,
            );
            toast.show(LIBRARY_COPY.uploaded, { tone: "success" });
          }}
        />
      ) : null}
    </div>
  );
}
