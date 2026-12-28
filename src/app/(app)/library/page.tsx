import { LibrarySection } from "@/components/library/LibrarySection";
import { LIBRARY_COPY } from "@/components/library/copy";
import { PAGE_SUBTITLE_CLASS, PAGE_TITLE_CLASS } from "@/components/ui/styles";
import { listAssets } from "@/modules/asset/service";

/**
 * 素材库页（docs/prd/02-library.md、docs/design/workbench.md §7.2）。
 *
 * 服务端取首屏素材，交互（搜索、筛选、上传、详情）在 `LibrarySection` 里。
 */
export const dynamic = "force-dynamic";

export default async function LibraryPage() {
  const assets = await listAssets();

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className={PAGE_TITLE_CLASS}>{LIBRARY_COPY.title}</h1>
        <p className={PAGE_SUBTITLE_CLASS}>{LIBRARY_COPY.subtitle}</p>
      </header>
      <LibrarySection initialAssets={assets} />
    </div>
  );
}
