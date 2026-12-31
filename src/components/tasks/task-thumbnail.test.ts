import { describe, expect, it } from "vitest";

import { thumbnailStyle } from "./task-thumbnail";

const IMAGE = "/api/files/assets/asset-1";

describe("task-thumbnail", () => {
  it("默认补 ?w=400，四方连续按 33% 平铺，其余用途裁切铺满", () => {
    expect(thumbnailStyle(IMAGE, "seamless")).toMatchObject({
      backgroundImage: `url("${IMAGE}?w=400")`,
      backgroundSize: "33%",
      backgroundRepeat: "repeat",
    });
    expect(thumbnailStyle(IMAGE, "compose")).toMatchObject({
      backgroundImage: `url("${IMAGE}?w=400")`,
      backgroundSize: "cover",
      backgroundPosition: "center",
    });
  });

  it("不知道用途时一律裁切，不冒充四方连续的平铺", () => {
    expect(thumbnailStyle(IMAGE, null)).toMatchObject({
      backgroundSize: "cover",
      backgroundPosition: "center",
    });
  });

  it("没有图片地址时不设置背景图，卡片留白而不是破图", () => {
    expect(thumbnailStyle(undefined, "compose")).toEqual({});
    expect(thumbnailStyle(null, "seamless")).toEqual({});
    expect(thumbnailStyle("", "compose")).toEqual({});
  });

  it("已带 ?w= 的地址原样保留，不会拼出第二个 ?", () => {
    const withWidth = `${IMAGE}?w=960`;
    expect(thumbnailStyle(withWidth, "compose").backgroundImage).toBe(`url("${withWidth}")`);
    expect(thumbnailStyle(withWidth, "seamless").backgroundImage).toBe(`url("${withWidth}")`);
  });

  it("已有其他查询参数时用 & 接上宽度", () => {
    expect(thumbnailStyle(`${IMAGE}?v=2`, "compose").backgroundImage).toBe(
      `url("${IMAGE}?v=2&w=400")`,
    );
  });

  it("可以指定宽度", () => {
    expect(thumbnailStyle(IMAGE, "compose", 960).backgroundImage).toBe(`url("${IMAGE}?w=960")`);
  });
});
