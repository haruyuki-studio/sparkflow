import { describe, expect, it } from "vitest";

import { thumbnailStyle } from "./task-thumbnail";

const IMAGE = "/api/files/assets/asset-1";

describe("task-thumbnail", () => {
  it("四方连续按 33% 平铺，其余用途裁切铺满", () => {
    expect(thumbnailStyle(IMAGE, "seamless")).toMatchObject({
      backgroundImage: `url("${IMAGE}")`,
      backgroundSize: "33%",
      backgroundRepeat: "repeat",
    });
    expect(thumbnailStyle(IMAGE, "compose")).toMatchObject({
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

  it("地址原样使用，不在客户端拼路由", () => {
    expect(thumbnailStyle(IMAGE, "compose").backgroundImage).toBe(`url("${IMAGE}")`);
  });
});
