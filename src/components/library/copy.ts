/**
 * 素材库的界面文案。集中一份，改说法只改这里，不在组件里散写。
 */
export const LIBRARY_COPY = {
  title: "素材库",
  subtitle: "图案源图、场景底图与白底底图都放这里，点上就能开新任务。",
  searchLabel: "搜索素材",
  searchPlaceholder: "搜索素材名",
  upload: "上传素材",
  filterLabel: "按类型筛选",
  allKinds: "全部",
  /** 计数行（MUST 6：筛选生效时显示筛选结果数）。 */
  count: (total: number) => `${total} 个素材 · 点击查看详情或直接用它新建任务`,
  countFiltered: (total: number) => `筛选出 ${total} 个素材 · 点击查看详情或直接用它新建任务`,
  emptyMessage: "还没有素材",
  emptyHint: "把攒下来的图传进来，按用途挑一个就能开始生成。",
  noMatch: "没有匹配的素材",
  noMatchHint: "换个关键词，或者把类型切回全部。",
  loadFailed: "素材没能加载出来",
  retry: "重试",
  detailClose: "关闭",
  uploadTitle: "上传素材",
  uploadSubmit: "加入素材库",
  uploadCancel: "取消",
  uploadFileLabel: "图片文件",
  uploadNoFile: "还没有选择图片",
  uploadNameLabel: "素材名称",
  uploadKindLabel: "素材类型",
  uploadSubmitFailed: "上传失败",
  uploaded: "素材已加入素材库",
} as const;
