/**
 * 成品图后处理：下载放大到指定长边、或统一尺寸的 PNG（`docs/acceptance/test-cases.md` F-02）。
 *
 * 与商品长图同一条契约：来源是该任务已完成的成品图，实时算、不落库。
 * 文件名由任务的标题拼出来，所以这里必须把 `content-disposition` 一并给出，
 * 浏览器才会按「任务标题-操作.png」存盘，而不是按 URL 的名字。
 */
import { requireUser } from "@/modules/auth/service";
import { route } from "@/lib/http";
import { AppError } from "@/lib/errors";
import { contentDispositionOf, postEdgeParamOf, postOpOf } from "@/modules/pipeline/post";
import { getPostProcessed, type PostProcessRequest } from "@/modules/pipeline/service";

export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

const BAD_OP_MESSAGE = "后处理只支持放大（upscale）与统一尺寸（fit）";
const BAD_EDGE_MESSAGE = "像素边长需要是 512 到 8192 之间、32 的整数倍";
const MISSING_FIT_SIZE_MESSAGE = "统一尺寸需要同时给出宽（w）与高（h）";

/** 解析 `?op=upscale&edge=…` / `?op=fit&w=…&h=…`；不成立的组合交给 `AppError` 报 400。 */
function requestOf(searchParams: URLSearchParams): PostProcessRequest {
  const op = postOpOf(searchParams.get("op"));
  if (op === null) {
    throw AppError.validationFailed(BAD_OP_MESSAGE, { field: "op" });
  }

  if (op === "upscale") {
    const edge = postEdgeParamOf(searchParams.get("edge"));
    if (edge === null) {
      throw AppError.validationFailed(BAD_EDGE_MESSAGE, { field: "edge" });
    }
    return { op, edge };
  }

  const rawWidth = searchParams.get("w");
  const rawHeight = searchParams.get("h");
  if (rawWidth === null || rawHeight === null) {
    throw AppError.validationFailed(MISSING_FIT_SIZE_MESSAGE, {
      field: rawWidth === null ? "w" : "h",
    });
  }

  const width = postEdgeParamOf(rawWidth);
  const height = postEdgeParamOf(rawHeight);
  if (width === null || height === null) {
    throw AppError.validationFailed(BAD_EDGE_MESSAGE, { field: width === null ? "w" : "h" });
  }

  return { op, canvas: { width, height } };
}

export const GET = route(async (request: Request, context: Context) => {
  await requireUser();
  const { id } = await context.params;
  const { bytes, mimeType, filename } = await getPostProcessed(
    id,
    requestOf(new URL(request.url).searchParams),
  );

  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": mimeType,
      // 后处理结果随成品图变，不能让浏览器把上一张按 URL 缓存住。
      "cache-control": "private, max-age=0, must-revalidate",
      "content-disposition": contentDispositionOf(filename),
    },
  });
});
